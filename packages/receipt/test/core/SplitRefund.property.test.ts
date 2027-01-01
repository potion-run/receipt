import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as CashRounding from "../../src/CashRounding.ts";
import * as Discount from "../../src/Discount.ts";
import type { PricingError } from "../../src/Error.ts";
import * as Fee from "../../src/Fee.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary and effect/Rational are the pinned property-testing APIs
import { CAD } from "../../src/money/currencies/CAD.ts";
import { SEK } from "../../src/money/currencies/SEK.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Refund from "../../src/Refund.ts";
import * as Rule from "../../src/Rule.ts";
import * as Split from "../../src/Split.ts";
import * as Tax from "../../src/Tax.ts";
import * as Tip from "../../src/Tip.ts";
import * as Count from "../../src/units/Count.ts";
import * as Mass from "../../src/units/Mass.ts";

const makeMoney = (currency: Currency, amount: bigint, scale = 2): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, scale));

const makeLine = (
  id: string,
  unitPrice: bigint,
  quantity = 1,
  currency: Currency = USD,
): Model.LineItem => makeQuantityLine(id, unitPrice, Count.each(quantity), currency);

const makeQuantityLine = (
  id: string,
  unitPrice: bigint,
  quantity: Model.LineItem["quantity"],
  currency: Currency = USD,
): Model.LineItem =>
  Model.LineItem.make({
    id,
    name: id,
    quantity,
    unitPrice: makeMoney(currency, unitPrice),
    modifiers: [],
  });

const makeState = (
  lines: ReadonlyArray<Model.LineItem>,
  currency: Currency = USD,
  adjustments: ReadonlyArray<Model.Adjustment> = [],
  taxLines: ReadonlyArray<Model.TaxLine> = [],
  fees: ReadonlyArray<Model.FeeLine> = [],
  tips: ReadonlyArray<Model.TipLine> = [],
  rounding: ReadonlyArray<Model.RoundingLine> = [],
): Model.PricingState =>
  Model.PricingState.make({
    currency,
    lines,
    adjustments,
    taxLines,
    fees,
    tips,
    rounding,
  });

const sumAmounts = (
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    const first = amounts[0];
    const zero = yield* Money.zero(first?.currency ?? USD, first?.scale ?? 2);

    return yield* Effect.reduce(
      amounts,
      () => zero,
      (total, amount) => Money.add(total, amount),
    );
  });

const sequentialQuantityRefunds = (
  state: Model.PricingState,
  lineId: string,
  quantities: ReadonlyArray<Model.LineItem["quantity"]>,
  priorRefunds: ReadonlyArray<Refund.Refund>,
): Effect.Effect<ReadonlyArray<Refund.Refund>, Refund.RefundError> =>
  Effect.gen(function* () {
    const [head, ...tail] = quantities;

    if (head === undefined) {
      return priorRefunds;
    }

    const refund = yield* Refund.byQuantities(state, [{ lineId, quantity: head }], {
      priorRefunds,
    });

    return yield* sequentialQuantityRefunds(
      state,
      lineId,
      tail,
      Array.append(priorRefunds, refund),
    );
  });

interface RawLine {
  readonly unitPrice: bigint;
  readonly quantity: number;
}

interface PricingCase {
  readonly lines: ReadonlyArray<RawLine>;
  readonly discount: bigint;
  readonly feePercent: number;
  readonly taxRate: number;
  readonly tip: bigint;
}

const unitPriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 100n, maximum: 20000n })),
);

const quantityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 })),
);

const rawLineArb: Arbitrary.Arbitrary<RawLine> = Arbitrary.map(
  Arbitrary.all([unitPriceArb, quantityArb]),
  ([unitPrice, quantity]) => ({ unitPrice, quantity }),
);

const linesArb = Arbitrary.array(rawLineArb, { minLength: 1, maxLength: 4 });

const discountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 99n })),
);

const feePercentArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 25 })),
);

const taxRates: ReadonlyArray<number> = [0, 0.05, 0.0825, 0.1, 0.2];

const taxRateArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: taxRates.length - 1 })),
  ),
  (index) => taxRates[index] ?? 0,
);

const tipArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n })),
);

const pricingCaseArb: Arbitrary.Arbitrary<PricingCase> = Arbitrary.map(
  Arbitrary.all([linesArb, discountArb, feePercentArb, taxRateArb, tipArb]),
  ([lines, discount, feePercent, taxRate, tip]) => ({
    lines,
    discount,
    feePercent,
    taxRate,
    tip,
  }),
);

const taxTableFor = (rate: number): Tax.TaxTable =>
  Tax.table(
    [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", rate)])],
    "standard",
  );

const evaluateCase = (raw: PricingCase): Effect.Effect<Model.PricingState, Tax.TaxError> =>
  Effect.gen(function* () {
    const lines = Array.map(raw.lines, (line, index) =>
      makeLine(`line-${index + 1}`, line.unitPrice, line.quantity),
    );

    const initial = makeState(lines);

    const rule = Rule.sequence([
      Discount.proRata(Discount.fixed(makeMoney(USD, raw.discount), "Coupon", "coupon")),
      Fee.percent(raw.feePercent, "Service fee", false, false, "fee"),
      Tax.rule(taxTableFor(raw.taxRate)),
      Tip.fixed(makeMoney(USD, raw.tip), "tip"),
    ]);

    return yield* Pipeline.evaluate(rule, initial);
  });

describe("Split checks", () => {
  it.effect("splits by seat with shared fractional items and penny-exact remainder", () =>
    Effect.gen(function* () {
      const state = makeState([
        makeLine("line-1", 1000n),
        makeLine("line-2", 2000n),
        makeLine("line-3", 333n),
      ]);

      const orderDiscount = yield* Discount.proRata(
        Discount.fixed(makeMoney(USD, 100n), "Coupon", "coupon"),
      )(state);

      const taxed = yield* Tax.rule(taxTableFor(0.1))(orderDiscount);
      const masterTotal = yield* Ledger.grandTotal(taxed);

      const groups: ReadonlyArray<Split.SplitGroup> = [
        Split.groupWithShares("seat-a", [Split.share("line-1", "1/2"), Split.share("line-2", 1)]),
        Split.groupWithShares("seat-b", [Split.share("line-1", "1/2"), Split.share("line-3", 1)]),
      ];

      const splits = yield* Split.bySeat(taxed, groups);
      const total = yield* Split.sum(splits);

      expect(Money.equal(total, masterTotal)).toBe(true);
      expect(splits.length).toBe(2);
      expect(Array.every(splits, (split) => Money.isPositive(split.amount))).toBe(true);
    }),
  );

  it.effect("splits evenly three ways with exact minor-unit remainder", () =>
    Effect.gen(function* () {
      const state = makeState([makeLine("line-1", 1000n)]);
      const splits = yield* Split.even(state, 3);
      const total = yield* Split.sum(splits);

      expect(Array.map(splits, (split) => split.amount.amount)).toEqual([334n, 333n, 333n]);
      expect(Money.equal(total, makeMoney(USD, 1000n))).toBe(true);
    }),
  );

  it.effect("splits custom amounts and assigns the remainder", () =>
    Effect.gen(function* () {
      const state = makeState([makeLine("line-1", 5000n)]);

      const splits = yield* Split.custom(state, [makeMoney(USD, 2000n), makeMoney(USD, 500n)]);

      const total = yield* Split.sum(splits);

      expect(splits.length).toBe(3);
      expect(splits[2]?.amount.amount).toBe(2500n);
      expect(splits[2]?.label).toBe("Remainder");
      expect(Money.equal(total, makeMoney(USD, 5000n))).toBe(true);
    }),
  );

  it.effect("rejects custom splits that exceed the master total", () =>
    Effect.gen(function* () {
      const state = makeState([makeLine("line-1", 1000n)]);

      const error = yield* Split.custom(state, [makeMoney(USD, 1200n)]).pipe(Effect.flip);

      expect(Predicate.isTagged(error, "InvalidPricingStateError")).toBe(true);
    }),
  );

  it.effect("rejects unknown lines and unassigned lines", () =>
    Effect.gen(function* () {
      const state = makeState([makeLine("line-1", 1000n), makeLine("line-2", 500n)]);

      const unknown = yield* Split.byItem(state, [Split.group("seat-a", ["missing"])]).pipe(
        Effect.flip,
      );

      const unassigned = yield* Split.byItem(state, [Split.group("seat-a", ["line-1"])]).pipe(
        Effect.flip,
      );

      expect(Predicate.isTagged(unknown, "InvalidPricingStateError")).toBe(true);
      expect(Predicate.isTagged(unassigned, "InvalidPricingStateError")).toBe(true);
    }),
  );
});

describe("Refunds", () => {
  const pricedCheck = () => {
    const state = makeState([makeLine("line-1", 1000n), makeLine("line-2", 2000n)]);

    const rule = Rule.sequence([
      Discount.proRata(Discount.fixed(makeMoney(USD, 300n), "Coupon", "coupon")),
      Tax.rule(taxTableFor(0.1)),
    ]);

    return Effect.runSync(Pipeline.evaluate(rule, state));
  };

  it.effect("reverses allocated discounts and taxes on partial line refunds", () =>
    Effect.gen(function* () {
      const state = pricedCheck();
      const first = yield* Refund.line(state, "line-1");
      const second = yield* Refund.line(state, "line-2");

      expect(first.amount.amount).toBe(990n);
      expect(first.lines[0]?.discounts.amount).toBe(100n);
      expect(first.lines[0]?.tax.amount).toBe(90n);
      expect(second.amount.amount).toBe(1980n);
      expect(first.amount.amount + second.amount.amount).toBe(2970n);
    }),
  );

  it.effect("refunds a full check line by line back to the paid total", () =>
    Effect.gen(function* () {
      const state = pricedCheck();
      const paid = yield* Ledger.grandTotal(state);
      const full = yield* Refund.full(state);

      const lineRefunds = yield* Effect.forEach(
        state.lines,
        (line) => Refund.line(state, line.id),
        { concurrency: 1 },
      );

      const lineTotal = yield* sumAmounts(Array.map(lineRefunds, (refund) => refund.amount));

      expect(full.amount.amount).toBe(paid.amount);
      expect(Money.equal(lineTotal, paid)).toBe(true);
    }),
  );

  it.effect("handles partial amount refunds proportionally with exact totals", () =>
    Effect.gen(function* () {
      const state = pricedCheck();
      const partial = yield* Refund.partial(state, makeMoney(USD, 1485n));

      const linesTotal = yield* sumAmounts(Array.map(partial.lines, (line) => line.amount));

      const discountTotal = yield* sumAmounts(Array.map(partial.lines, (line) => line.discounts));

      const taxTotal = yield* sumAmounts(Array.map(partial.lines, (line) => line.tax));

      expect(partial.amount.amount).toBe(1485n);
      expect(Money.equal(linesTotal, makeMoney(USD, 1485n))).toBe(true);
      expect(discountTotal.amount).toBe(150n);
      expect(taxTotal.amount).toBe(135n);
    }),
  );

  it.effect("rejects over-refunds and zero refunds", () =>
    Effect.gen(function* () {
      const state = pricedCheck();

      const over = yield* Refund.partial(state, makeMoney(USD, 5000n)).pipe(Effect.flip);

      const zero = yield* Refund.partial(state, makeMoney(USD, 0n)).pipe(Effect.flip);

      expect(Predicate.isTagged(over, "InvalidPricingStateError")).toBe(true);
      expect(Predicate.isTagged(zero, "InvalidPricingStateError")).toBe(true);
    }),
  );
});

describe("Quantity refunds", () => {
  const pricedQuantityCheck = () => {
    const state = makeState([makeQuantityLine("line-1", 701n, Count.each(3))]);

    const rule = Rule.sequence([
      Discount.proRata(Discount.fixed(makeMoney(USD, 500n), "Coupon", "coupon")),
      Tax.rule(taxTableFor(0.0825)),
    ]);

    return Effect.runSync(Pipeline.evaluate(rule, state));
  };

  it.effect("returns partial quantities cumulatively with exact full totals", () =>
    Effect.gen(function* () {
      const state = pricedQuantityCheck();
      const full = yield* Refund.line(state, "line-1");

      const first = yield* Refund.byQuantities(state, [
        { lineId: "line-1", quantity: Count.each(1) },
      ]);

      const second = yield* Refund.byQuantities(
        state,
        [{ lineId: "line-1", quantity: Count.each(1) }],
        {
          priorRefunds: [first],
        },
      );

      const third = yield* Refund.byQuantities(
        state,
        [{ lineId: "line-1", quantity: Count.each(1) }],
        {
          priorRefunds: [first, second],
        },
      );

      const parts = [first, second, third];
      const total = yield* sumAmounts(Array.map(parts, (refund) => refund.amount));

      const taxTotal = yield* sumAmounts(
        Array.map(parts, (refund) => refund.lines[0]?.tax ?? makeMoney(USD, 0n)),
      );

      const fullTax = full.lines[0]?.tax ?? makeMoney(USD, 0n);

      expect(Money.equal(total, full.amount)).toBe(true);
      expect(Money.equal(taxTotal, fullTax)).toBe(true);
      expect(first.lines[0]?.quantity).toBeDefined();
      expect(Equal.equals(first.lines[0]?.quantity, Count.each(1))).toBe(true);
    }),
  );

  it.effect("tracks remaining mass quantities and rejects over-refunds", () =>
    Effect.gen(function* () {
      const state = makeState([makeQuantityLine("mass-1", 2400n, Mass.kilogram(1))]);

      const first = yield* Refund.byQuantities(state, [
        { lineId: "mass-1", quantity: Mass.grams(250) },
      ]);

      const remaining = yield* Refund.remainingQuantities(state, [first]);
      const remainingQuantity = remaining[0]?.quantity;

      const over = yield* Refund.byQuantities(
        state,
        [{ lineId: "mass-1", quantity: Mass.grams(800) }],
        {
          priorRefunds: [first],
        },
      ).pipe(Effect.flip);

      expect(remaining[0]?.lineId).toBe("mass-1");
      expect(remainingQuantity !== undefined).toBe(true);
      expect(
        remainingQuantity !== undefined && Equal.equals(remainingQuantity, Mass.grams(750)),
      ).toBe(true);
      expect(Predicate.isTagged(over, "InvalidPricingStateError")).toBe(true);
    }),
  );

  it.effect("refunds part of a fully discounted line without dividing by zero", () =>
    Effect.gen(function* () {
      const state = makeState([makeQuantityLine("free-1", 1000n, Count.each(2))]);
      const discounted = yield* Pipeline.evaluate(Discount.percent(100), state);

      const first = yield* Refund.byQuantities(discounted, [
        { lineId: "free-1", quantity: Count.each(1) },
      ]);

      const remaining = yield* Refund.remainingQuantities(discounted, [first]);
      const remainingQuantity = remaining[0]?.quantity;

      expect(first.amount.amount).toBe(0n);
      expect(first.lines[0]?.gross.amount).toBe(1000n);
      expect(first.lines[0]?.discounts.amount).toBe(1000n);
      expect(
        remainingQuantity !== undefined && Equal.equals(remainingQuantity, Count.each(1)),
      ).toBe(true);
    }),
  );

  it.effect("rejects invalid quantity requests and mixed prior refunds", () =>
    Effect.gen(function* () {
      const state = pricedQuantityCheck();
      const single = makeState([makeQuantityLine("line-1", 1000n, Count.each(2))]);
      const partial = yield* Refund.partial(single, makeMoney(USD, 500n));
      const legacyFull = yield* Refund.line(single, "line-1");
      const remainingAfterFull = yield* Refund.remainingQuantities(single, [legacyFull]);
      const remainingAfterFullQuantity = remainingAfterFull[0]?.quantity;

      const errors = [
        yield* Refund.byQuantities(state, []).pipe(Effect.flip),
        yield* Refund.byQuantities(state, [{ lineId: "line-1", quantity: Count.each(4) }]).pipe(
          Effect.flip,
        ),
        yield* Refund.byQuantities(state, [{ lineId: "missing", quantity: Count.each(1) }]).pipe(
          Effect.flip,
        ),
        yield* Refund.byQuantities(state, [
          { lineId: "line-1", quantity: Count.each(1) },
          { lineId: "line-1", quantity: Count.each(1) },
        ]).pipe(Effect.flip),
        yield* Refund.byQuantities(state, [{ lineId: "line-1", quantity: Count.each(0) }]).pipe(
          Effect.flip,
        ),
        yield* Refund.byQuantities(state, [{ lineId: "line-1", quantity: Mass.grams(1) }]).pipe(
          Effect.flip,
        ),
        yield* Refund.byQuantities(single, [{ lineId: "line-1", quantity: Count.each(1) }], {
          priorRefunds: [partial],
        }).pipe(Effect.flip),
      ];

      for (const error of errors) {
        expect(Predicate.isTagged(error, "InvalidPricingStateError")).toBe(true);
      }

      expect(
        remainingAfterFullQuantity !== undefined &&
          Equal.equals(remainingAfterFullQuantity, Count.each(0)),
      ).toBe(true);
    }),
  );

  it.effect("supports payoutKind on refund builders and withPayoutKind", () =>
    Effect.gen(function* () {
      const state = pricedQuantityCheck();
      const full = yield* Refund.full(state, { payoutKind: "card", id: "refund-card" });
      const lineRefund = yield* Refund.line(state, "line-1", "custom-line", "first");
      const linesRefund = yield* Refund.lines(state, ["line-1"], { payoutKind: "lanka-qr" });

      const partial = yield* Refund.partial(state, makeMoney(USD, 100n), { payoutKind: "cash" });

      const updated = Refund.withPayoutKind(partial, "store-credit");

      const quantity = yield* Refund.byQuantities(
        state,
        [{ lineId: "line-1", quantity: Count.each(1) }],
        {
          payoutKind: "card",
        },
      );

      expect(full.id).toBe("refund-card");
      expect(full.payoutKind).toBe("card");
      expect(lineRefund.id).toBe("custom-line");
      expect(lineRefund.payoutKind).toBeUndefined();
      expect(linesRefund.payoutKind).toBe("lanka-qr");
      expect(partial.payoutKind).toBe("cash");
      expect(updated.payoutKind).toBe("store-credit");
      expect(Money.equal(updated.amount, partial.amount)).toBe(true);
      expect(quantity.payoutKind).toBe("card");
    }),
  );
});

describe("Cash rounding", () => {
  it.effect("rounds Swedish and Canadian cash to the nearest five cents", () =>
    Effect.gen(function* () {
      const sek = yield* CashRounding.round(makeMoney(SEK, 1298n), makeMoney(SEK, 5n));
      const cadDown = yield* CashRounding.round(makeMoney(CAD, 1232n), makeMoney(CAD, 5n));
      const cadUp = yield* CashRounding.round(makeMoney(CAD, 1233n), makeMoney(CAD, 5n));
      const tie = yield* CashRounding.round(makeMoney(CAD, 1233n), makeMoney(CAD, 5n));

      expect(sek.rounded.amount).toBe(1300n);
      expect(sek.adjustment.amount).toBe(2n);
      expect(cadDown.rounded.amount).toBe(1230n);
      expect(cadDown.adjustment.amount).toBe(-2n);
      expect(cadUp.rounded.amount).toBe(1235n);
      expect(cadUp.adjustment.amount).toBe(2n);
      expect(tie.rounded.amount).toBe(1235n);
    }),
  );

  it.effect("uses tender-specific increments and skips rounding for card tenders", () =>
    Effect.gen(function* () {
      const rules = [CashRounding.rule("cash", makeMoney(CAD, 5n))];
      const amount = makeMoney(CAD, 1233n);
      const cash = yield* CashRounding.roundForTender(amount, rules, "cash");
      const card = yield* CashRounding.roundForTender(amount, rules, "card");

      expect(cash.rounded.amount).toBe(1235n);
      expect(card.rounded.amount).toBe(1233n);
      expect(card.adjustment.amount).toBe(0n);

      const state = makeState([makeLine("line-1", 1233n, 1, CAD)], CAD);
      const cashState = yield* CashRounding.applyForTender(state, rules, "cash");
      const cardState = yield* CashRounding.applyForTender(state, rules, "card");
      const cashTotal = yield* Ledger.grandTotal(cashState);

      expect(cashTotal.amount).toBe(1235n);
      expect(cashState.rounding.length).toBe(1);
      expect(Equal.equals(cardState, state)).toBe(true);
    }),
  );

  it.effect("applies a cash rounding adjustment to a pricing state", () =>
    Effect.gen(function* () {
      const state = makeState([makeLine("line-1", 1232n, 1, CAD)], CAD);
      const rounded = yield* CashRounding.apply(state, makeMoney(CAD, 5n));
      const total = yield* Ledger.grandTotal(rounded);

      expect(total.amount).toBe(1230n);
      expect(rounded.rounding[0]?.amount.amount).toBe(-2n);
    }),
  );

  it.effect("rejects non-positive increments", () =>
    Effect.gen(function* () {
      const error = yield* CashRounding.round(makeMoney(USD, 1000n), makeMoney(USD, 0n)).pipe(
        Effect.flip,
      );

      expect(Predicate.isTagged(error, "InvalidPricingStateError")).toBe(true);
    }),
  );
});

describe("split and refund property invariants", () => {
  it.effect.prop(
    "sums seat, shared fractional, even, and custom splits to the master total",
    { raw: pricingCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const state = yield* evaluateCase(raw);
        const masterTotal = yield* Ledger.grandTotal(state);
        const first = state.lines[0];

        if (first === undefined) {
          return false;
        }

        const tailA = Array.filter(state.lines, (_, index) => index > 0 && index % 2 === 1);
        const tailB = Array.filter(state.lines, (_, index) => index > 0 && index % 2 === 0);

        const groups: ReadonlyArray<Split.SplitGroup> = [
          {
            id: "seat-a",
            label: "Seat A",
            shares: [
              Split.share(first.id, "1/2"),
              ...Array.map(tailA, (line) => Split.share(line.id)),
            ],
          },
          {
            id: "seat-b",
            label: "Seat B",
            shares: [
              Split.share(first.id, "1/2"),
              ...Array.map(tailB, (line) => Split.share(line.id)),
            ],
          },
        ];

        const seatSplits = yield* Split.bySeat(state, groups);
        const seatTotal = yield* Split.sum(seatSplits);
        const evenSplits = yield* Split.even(state, 3);
        const evenTotal = yield* Split.sum(evenSplits);
        const customValue = masterTotal.amount / 3n > 0n ? masterTotal.amount / 3n : 1n;
        const customAmount = yield* Money.make(USD, customValue, masterTotal.scale);
        const customSplits = yield* Split.custom(state, [customAmount]);
        const customTotal = yield* Split.sum(customSplits);

        return (
          Money.equal(seatTotal, masterTotal) &&
          Money.equal(evenTotal, masterTotal) &&
          Money.equal(customTotal, masterTotal) &&
          Money.isPositive(seatTotal)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-split-refund" } },
  );

  it.effect.prop(
    "makes full line-by-line refunds equal the paid total",
    { raw: pricingCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const state = yield* evaluateCase(raw);
        const paid = yield* Ledger.grandTotal(state);
        const full = yield* Refund.full(state);

        const lineRefunds = yield* Effect.forEach(
          state.lines,
          (line) => Refund.line(state, line.id),
          { concurrency: 1 },
        );

        const lineTotal = yield* sumAmounts(Array.map(lineRefunds, (refund) => refund.amount));
        const partialValue = paid.amount / 2n > 0n ? paid.amount / 2n : 1n;
        const partialAmount = yield* Money.make(USD, partialValue, paid.scale);
        const partial = yield* Refund.partial(state, partialAmount);

        const partialLinesTotal = yield* sumAmounts(
          Array.map(partial.lines, (line) => line.amount),
        );

        return (
          paid.amount > 0n &&
          Money.equal(full.amount, paid) &&
          Money.equal(lineTotal, paid) &&
          Money.equal(partial.amount, partialAmount) &&
          Money.equal(partialLinesTotal, partialAmount)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-split-refund" } },
  );

  it.effect.prop(
    "sums partitioned quantity refunds to exact line amounts and taxes",
    { raw: pricingCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const state = yield* evaluateCase(raw);

        const checks = yield* Effect.forEach(
          state.lines,
          (line, index) =>
            Effect.gen(function* () {
              const rawLine = raw.lines[index];

              if (rawLine === undefined) {
                return false;
              }

              const expected = yield* Refund.line(state, line.id);
              const expectedLine = expected.lines[0];

              if (expectedLine === undefined) {
                return false;
              }

              const chunks = Array.makeBy(rawLine.quantity, () => Count.each(1));
              const refunds = yield* sequentialQuantityRefunds(state, line.id, chunks, []);
              const total = yield* sumAmounts(Array.map(refunds, (refund) => refund.amount));

              const taxTotal = yield* sumAmounts(
                Array.map(refunds, (refund) => refund.lines[0]?.tax ?? makeMoney(USD, 0n)),
              );

              return Money.equal(total, expected.amount) && Money.equal(taxTotal, expectedLine.tax);
            }),
          { concurrency: 1 },
        );

        return Array.every(checks, (check) => check);
      }),
    { arbitrary: { runs: 40, seed: "recipt-split-refund" } },
  );
});
