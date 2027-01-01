import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Discount from "../../src/Discount.ts";
import * as Fx from "../../src/Fx.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact FX test rates
import { USD } from "../../src/money/currencies/USD.ts";
import type { CurrencyMismatchError, InvalidScaleError } from "../../src/money/Error.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Rule from "../../src/Rule.ts";
import * as Trace from "../../src/Trace.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const makeLine = (id: string, name: string, quantity: number, unitPrice: bigint): Model.LineItem =>
  Model.LineItem.make({
    id,
    name,
    quantity: Count.each(quantity),
    unitPrice: makeMoney(unitPrice),
    modifiers: [],
  });

const makeState = (unitPrice = 1150n, quantity = 1): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [makeLine("line-1", "Coffee", quantity, unitPrice)],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const appendAdjustment =
  (id: string, label: string, amount: bigint): Rule.PricingRule<never, never, never> =>
  (state) =>
    Effect.succeed(
      Model.PricingState.make({
        currency: state.currency,
        lines: state.lines,
        adjustments: [
          ...state.adjustments,
          Model.Adjustment.make({ id, label, amount: makeMoney(amount) }),
        ],
        taxLines: state.taxLines,
        fees: state.fees,
        tips: state.tips,
        rounding: state.rounding,
      }),
    );

type SpendError = CurrencyMismatchError | InvalidScaleError;

const minimumSpendEligibility =
  (minimumAmount: bigint, reason: string): Rule.EligibilityCheck<SpendError> =>
  (state) =>
    Effect.gen(function* () {
      const gross = yield* Ledger.gross(state);
      const minimum = makeMoney(minimumAmount);
      const meetsMinimum = yield* Money.greaterThanOrEqual(gross, minimum);

      if (meetsMinimum) {
        return Trace.Eligible.make({});
      }

      const missingAmount = yield* Money.subtract(minimum, gross);

      return Trace.Ineligible.make({ reason, missingAmount });
    });

const minimumQuantityEligibility =
  (minimumQuantity: number, reason: string): Rule.EligibilityCheck =>
  (state) => {
    const total = Array.reduce(state.lines, 0n, (sum, line) => {
      const quantity = line.quantity.value;

      return sum + quantity.numerator / quantity.denominator;
    });

    if (total >= BigInt(minimumQuantity)) {
      return Trace.Eligible.make({});
    }

    return Trace.Ineligible.make({
      reason,
      missingQuantity: Count.each(BigInt(minimumQuantity) - total),
    });
  };

const roundTrip = <A, E>(schema: Schema.Codec<A, E, never, never>, value: A): A => {
  const encoded = Effect.runSync(Schema.encodeEffect(schema)(value));
  const decoded = Effect.runSync(Schema.decodeEffect(schema)(encoded));

  return decoded;
};

const findSkipped = (trace: ReadonlyArray<Trace.TraceEntry>) =>
  Option.getOrUndefined(Array.findFirst(trace, Schema.is(Trace.Skipped)));

const findApplied = (trace: ReadonlyArray<Trace.TraceEntry>) =>
  Option.getOrUndefined(Array.findFirst(trace, Schema.is(Trace.Applied)));

const findLost = (trace: ReadonlyArray<Trace.TraceEntry>) =>
  Option.getOrUndefined(Array.findFirst(trace, Schema.is(Trace.LostCompetition)));

describe("trace schemas", () => {
  it("round-trips trace entries and eligibility results through Schema", () => {
    const applied = Trace.Applied.make({ ruleId: "coupon-10", ruleLabel: "10% off" });

    const skipped = Trace.Skipped.make({
      ruleId: "coupon-20",
      ruleLabel: "20% off",
      reason: "Minimum spend not met",
      missingAmount: makeMoney(850n),
    });

    const lost = Trace.LostCompetition.make({
      ruleId: "coupon-10",
      ruleLabel: "10% off",
      winnerId: "coupon-20",
      winnerGrandTotal: makeMoney(800n),
      grandTotal: makeMoney(900n),
    });

    expect(Equal.equals(roundTrip(Trace.TraceEntry, applied), applied)).toBe(true);
    expect(Equal.equals(roundTrip(Trace.TraceEntry, skipped), skipped)).toBe(true);
    expect(Equal.equals(roundTrip(Trace.TraceEntry, lost), lost)).toBe(true);

    const eligible = Trace.Eligible.make({});

    const ineligible = Trace.Ineligible.make({
      reason: "Need more items",
      missingAmount: makeMoney(250n),
      missingQuantity: Count.each(2),
    });

    expect(Equal.equals(roundTrip(Trace.EligibilityResult, eligible), eligible)).toBe(true);
    expect(Equal.equals(roundTrip(Trace.EligibilityResult, ineligible), ineligible)).toBe(true);
  });
});

describe("rule eligibility tracing", () => {
  it.effect("records skipped coupons with their rejection reason", () =>
    Effect.gen(function* () {
      const state = makeState(500n, 1);

      const coupon = Rule.whenEligible(
        "coupon-20",
        "20% off",
        () =>
          Trace.Ineligible.make({
            reason: "Coupon requires a matching SKU",
          }),
        Discount.orderPercent(20, "20% off", "coupon-20"),
      );

      const traced = yield* Trace.evaluateWithTrace(coupon, state);
      const skipped = findSkipped(traced.trace);

      expect(traced.trace.length).toBe(1);
      expect(skipped?._tag).toBe("Skipped");
      expect(skipped?.ruleId).toBe("coupon-20");
      expect(skipped?.ruleLabel).toBe("20% off");
      expect(skipped?.reason).toBe("Coupon requires a matching SKU");
      expect(traced.receipt.adjustments.length).toBe(0);
      expect(traced.receipt.totals.grandTotal.amount).toBe(500n);
      const evaluated = yield* Pipeline.evaluate(coupon, state);

      expect(Equal.equals(evaluated, state)).toBe(true);
    }),
  );

  it.effect("records applied rules and keeps untraced evaluation unchanged", () =>
    Effect.gen(function* () {
      const state = makeState(1000n, 1);

      const coupon = Rule.whenEligible(
        "coupon-10",
        "10% off",
        () => Trace.Eligible.make({}),
        Discount.orderPercent(10, "10% off", "coupon-10"),
      );

      const traced = yield* Trace.evaluateWithTrace(coupon, state);
      const applied = findApplied(traced.trace);

      expect(applied?._tag).toBe("Applied");
      expect(applied?.ruleId).toBe("coupon-10");
      expect(applied?.ruleLabel).toBe("10% off");
      expect(traced.receipt.totals.discounts.amount).toBe(100n);
      expect(traced.receipt.totals.grandTotal.amount).toBe(900n);

      const untraced = yield* Pipeline.evaluate(coupon, state);

      expect(untraced.adjustments.length).toBe(1);
      expect((yield* Ledger.grandTotal(untraced)).amount).toBe(900n);
    }),
  );

  it.effect("supports curried evaluation and metadata calls", () =>
    Effect.gen(function* () {
      const state = makeState(1000n, 1);
      const check: Rule.EligibilityCheck = () => Trace.Eligible.make({});
      const curried = Rule.whenEligible("curried", check)(appendAdjustment("adj-1", "Fixed", 100n));

      const metadata = Rule.whenEligible(
        { id: "meta", label: "Metadata rule" },
        check,
        appendAdjustment("adj-2", "Fixed", 200n),
      );

      const first = yield* Trace.evaluateWithTrace(curried)(state);
      const second = yield* Trace.evaluateWithTrace(state, metadata);

      expect(first.trace[0]?.ruleId).toBe("curried");
      expect(first.receipt.totals.grandTotal.amount).toBe(900n);
      expect(second.trace[0]?._tag).toBe("Applied");
      expect(second.trace[0]?.ruleLabel).toBe("Metadata rule");
      expect(second.receipt.totals.grandTotal.amount).toBe(800n);
    }),
  );
});

describe("bestOf traces", () => {
  it.effect("records the winner as applied and losers as lost competition", () =>
    Effect.gen(function* () {
      const state = makeState(1000n, 1);

      const tenPercent = Rule.whenEligible(
        "coupon-10",
        "10% off",
        () => Trace.Eligible.make({}),
        Discount.orderPercent(10, "10% off", "coupon-10"),
      );

      const twentyPercent = Rule.whenEligible(
        "coupon-20",
        "20% off",
        () => Trace.Eligible.make({}),
        Discount.orderPercent(20, "20% off", "coupon-20"),
      );

      const traced = yield* Trace.evaluateWithTrace(Rule.bestOf(tenPercent, twentyPercent), state);

      const lost = findLost(traced.trace);
      const applied = findApplied(traced.trace);

      expect(traced.trace.length).toBe(2);
      expect(applied?.ruleId).toBe("coupon-20");
      expect(lost?._tag).toBe("LostCompetition");
      expect(lost?.ruleId).toBe("coupon-10");
      expect(lost?.winnerId).toBe("coupon-20");
      expect(lost?.grandTotal.amount).toBe(900n);
      expect(lost?.winnerGrandTotal.amount).toBe(800n);
      expect(traced.receipt.totals.grandTotal.amount).toBe(800n);

      const untraced = yield* Pipeline.evaluate(Rule.bestOf(tenPercent, twentyPercent), state);

      expect((yield* Ledger.grandTotal(untraced)).amount).toBe(800n);
    }),
  );

  it.effect("traces unnamed bestOf candidates and preserves skipped candidates", () =>
    Effect.gen(function* () {
      const state = makeState(1000n, 1);

      const best = yield* Trace.evaluateWithTrace(
        Rule.bestOf(
          appendAdjustment("adj-a", "Small", 100n),
          appendAdjustment("adj-b", "Large", 300n),
        ),
        state,
      );

      expect(best.trace.length).toBe(2);
      expect(best.trace[0]?._tag).toBe("LostCompetition");
      expect(best.trace[1]?._tag).toBe("Applied");
      expect(best.receipt.totals.grandTotal.amount).toBe(700n);

      const ineligible = Rule.whenEligible(
        "coupon-20",
        "20% off",
        () => Trace.Ineligible.make({ reason: "Not eligible" }),
        Discount.orderPercent(20, "20% off", "coupon-20"),
      );

      const eligible = Rule.whenEligible(
        "coupon-10",
        "10% off",
        () => Trace.Eligible.make({}),
        Discount.orderPercent(10, "10% off", "coupon-10"),
      );

      const mixed = yield* Trace.evaluateWithTrace(Rule.bestOf(ineligible, eligible), state);
      const mixedSkipped = findSkipped(mixed.trace);
      const mixedApplied = findApplied(mixed.trace);

      expect(mixedSkipped?.ruleId).toBe("coupon-20");
      expect(mixedApplied?.ruleId).toBe("coupon-10");
      expect(mixed.receipt.totals.grandTotal.amount).toBe(900n);
    }),
  );
});

describe("near-miss upsell hints", () => {
  it.effect("reports missing spend for free shipping", () =>
    Effect.gen(function* () {
      const state = makeState(1150n, 1);

      const freeShipping = Rule.whenEligible(
        "free-shipping",
        "free shipping",
        minimumSpendEligibility(2000n, "Minimum spend for free shipping not met"),
        appendAdjustment("shipping-credit", "Free shipping", 500n),
      );

      const traced = yield* Trace.evaluateWithTrace(freeShipping, state);
      const skipped = findSkipped(traced.trace);

      expect(skipped?._tag).toBe("Skipped");
      expect(skipped?.reason).toBe("Minimum spend for free shipping not met");
      expect(skipped?.missingAmount?.amount).toBe(850n);
      expect(skipped?.hint).toBe("Add $8.50 more for free shipping");
      expect(traced.hints).toEqual(["Add $8.50 more for free shipping"]);
      expect(Trace.upsellHints(traced.trace)).toEqual(["Add $8.50 more for free shipping"]);
      expect(traced.receipt.adjustments.length).toBe(0);
    }),
  );

  it.effect("reports missing quantity for bundle thresholds", () =>
    Effect.gen(function* () {
      const state = makeState(500n, 1);

      const bundle = Rule.whenEligible(
        "bundle-3",
        "bundle pricing",
        minimumQuantityEligibility(2, "Add more items for bundle pricing"),
        appendAdjustment("bundle-discount", "Bundle discount", 100n),
      );

      const traced = yield* Trace.evaluateWithTrace(bundle, state);
      const skipped = findSkipped(traced.trace);

      expect(skipped?._tag).toBe("Skipped");
      expect(skipped?.missingQuantity).toBeDefined();
      expect(skipped?.hint).toBe("Add 1 more for bundle pricing");
      expect(traced.hints).toEqual(["Add 1 more for bundle pricing"]);
    }),
  );
});

describe("traced receipt FX", () => {
  it.effect("threads a configured FX snapshot onto traced receipts", () =>
    Effect.gen(function* () {
      const fx = Fx.snapshot({
        presentmentCurrency: USD,
        settlementCurrency: USD,
        rate: Rational.makeUnsafe(1n, 1n),
        refundPolicy: "original-rate",
      });

      const state = makeState(1000n, 1);

      const traced = yield* Trace.evaluateWithTrace(
        Discount.orderPercent(10, "10% off", "coupon-10"),
        state,
        fx,
      );

      expect(traced.receipt.fx?.rate.numerator).toBe(1n);
      expect(traced.receipt.fx?.refundPolicy).toBe("original-rate");
    }),
  );
});
