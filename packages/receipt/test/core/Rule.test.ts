import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Rule from "../../src/Rule.ts";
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

const makeAdjustment = (
  id: string,
  label: string,
  amount: bigint,
  lineId?: string,
): Model.Adjustment =>
  lineId === undefined
    ? Model.Adjustment.make({ id, label, amount: makeMoney(amount) })
    : Model.Adjustment.make({ id, label, amount: makeMoney(amount), lineId });

const makeState = (): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [makeLine("line-1", "Coffee", 2, 300n), makeLine("line-2", "Tea", 1, 400n)],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const appendAdjustment =
  (
    id: string,
    label: string,
    amount: bigint,
    lineId?: string,
  ): Rule.PricingRule<never, never, never> =>
  (state) =>
    Effect.succeed(
      Model.PricingState.make({
        currency: state.currency,
        lines: state.lines,
        adjustments: [...state.adjustments, makeAdjustment(id, label, amount, lineId)],
        taxLines: state.taxLines,
        fees: state.fees,
        tips: state.tips,
        rounding: state.rounding,
      }),
    );

class SurchargeService extends Context.Service<
  SurchargeService,
  { readonly amount: Money.Money<string> }
>()("@potion.run/receipt/test/core/Rule.test/SurchargeService") {}

describe("Rule combinators", () => {
  it.effect("keeps state unchanged with identity", () =>
    Effect.gen(function* () {
      const state = makeState();
      const result = yield* Rule.identity(state);

      expect(Equal.equals(result, state)).toBe(true);
    }),
  );

  it("composes pure and effectful rules through sequence", () => {
    const pureRule = appendAdjustment("adj-1", "Coupon", 100n);

    const effectfulRule: Rule.PricingRule<never, never, SurchargeService> = (state) =>
      Effect.gen(function* () {
        const surcharge = yield* SurchargeService;

        return Model.PricingState.make({
          currency: state.currency,
          lines: state.lines,
          adjustments: [
            ...state.adjustments,
            Model.Adjustment.make({
              id: "adj-2",
              label: "Surcharge",
              amount: surcharge.amount,
            }),
          ],
          taxLines: state.taxLines,
          fees: state.fees,
          tips: state.tips,
          rounding: state.rounding,
        });
      });

    const pipeline = Rule.sequence([pureRule, effectfulRule]);
    const program = Pipeline.evaluate(pipeline, makeState());

    const result = program.pipe(
      Effect.provideService(SurchargeService, { amount: makeMoney(50n) }),
      Effect.runSync,
    );

    expect(result.adjustments.length).toBe(2);
    expect(result.adjustments[0].amount.amount).toBe(100n);
    expect(result.adjustments[1].amount.amount).toBe(50n);
  });

  it("propagates typed failures from sequenced rules", () => {
    const failing: Rule.PricingRule<never, string, never> = () => Effect.fail("rule failed");
    const pipeline = Rule.sequence(failing, appendAdjustment("adj-1", "Coupon", 100n));
    const error = Pipeline.evaluate(pipeline, makeState()).pipe(Effect.flip, Effect.runSync);

    expect(error).toBe("rule failed");
  });

  it.effect("applies rules conditionally with when", () =>
    Effect.gen(function* () {
      const state = makeState();
      const rule = appendAdjustment("adj-1", "Coupon", 100n);
      const applied = yield* Rule.when((current) => current.lines.length === 2, rule)(state);
      const skipped = yield* Rule.when(() => false, rule)(state);

      expect(applied.adjustments.length).toBe(1);
      expect(Equal.equals(skipped, state)).toBe(true);
    }),
  );

  it.effect("transforms each line with forLines", () =>
    Effect.gen(function* () {
      const state = makeState();

      const updated = yield* Rule.forLines((line, index) =>
        Effect.succeed(
          Model.LineItem.make({
            id: line.id,
            name: `${line.name}-${index}`,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            modifiers: line.modifiers,
          }),
        ),
      )(state);

      expect(updated.lines[0].name).toBe("Coffee-0");
      expect(updated.lines[1].name).toBe("Tea-1");
      expect(updated.adjustments.length).toBe(0);
    }),
  );

  it.effect("picks the lowest grand total with bestOf without sharing candidate mutations", () =>
    Effect.gen(function* () {
      const state = makeState();
      const largerDiscount = appendAdjustment("adj-a", "A", 100n);
      const smallerDiscount = appendAdjustment("adj-b", "B", 300n);
      const result = yield* Rule.bestOf(largerDiscount, smallerDiscount)(state);

      expect(result.adjustments.length).toBe(1);
      expect(result.adjustments[0].label).toBe("B");
      expect(result.adjustments[0].amount.amount).toBe(300n);
      expect(state.adjustments.length).toBe(0);
      expect((yield* Ledger.grandTotal(state)).amount).toBe(1000n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(700n);
    }),
  );

  it.effect("stops after the first matching rule with exclusive", () =>
    Effect.gen(function* () {
      const state = makeState();
      const noMatch = Rule.when(() => false, appendAdjustment("adj-a", "A", 100n));
      const firstMatch = appendAdjustment("adj-b", "B", 200n);
      const laterMatch = appendAdjustment("adj-c", "C", 300n);
      const result = yield* Rule.exclusive(noMatch, firstMatch, laterMatch)(state);

      expect(result.adjustments.length).toBe(1);
      expect(result.adjustments[0].label).toBe("B");
    }),
  );

  it.effect("caps total discounts with cap in both call styles", () =>
    Effect.gen(function* () {
      const state = makeState();
      const rule = appendAdjustment("adj-1", "Coupon", 150n);
      const capped = yield* Rule.cap(makeMoney(100n), rule)(state);
      const curried = yield* Rule.cap(makeMoney(100n))(rule)(state);

      const underLimit = yield* Rule.cap(
        makeMoney(200n),
        appendAdjustment("adj-1", "Coupon", 50n),
      )(state);

      expect((yield* Ledger.discounts(capped)).amount).toBe(100n);
      expect(capped.adjustments[0].amount.amount).toBe(100n);
      expect((yield* Ledger.discounts(curried)).amount).toBe(100n);
      expect((yield* Ledger.discounts(underLimit)).amount).toBe(50n);
    }),
  );

  it.effect("allocates order-level adjustments across lines proportionally", () =>
    Effect.gen(function* () {
      const state = makeState();
      const orderDiscount = appendAdjustment("adj-order", "Order coupon", 100n);
      const result = yield* Rule.allocate(orderDiscount)(state);

      expect(result.adjustments.length).toBe(2);
      expect(result.adjustments[0].lineId).toBe("line-1");
      expect(result.adjustments[0].amount.amount).toBe(60n);
      expect(result.adjustments[1].lineId).toBe("line-2");
      expect(result.adjustments[1].amount.amount).toBe(40n);
      expect((yield* Ledger.discounts(result)).amount).toBe(100n);
      expect(state.adjustments.length).toBe(0);
    }),
  );

  it.effect("exposes penny-exact allocation for explicit ratios", () =>
    Effect.gen(function* () {
      const shares = yield* Rule.allocate(makeMoney(100n), [1n, 1n, 1n]);

      expect(shares.length).toBe(3);
      expect(Array.reduce(shares, 0n, (total, share) => total + share.amount)).toBe(100n);
    }),
  );
});

describe("Pipeline evaluation", () => {
  it("evaluates effectful rules with explicit and curried arguments", () => {
    const rule: Rule.PricingRule<never, never, SurchargeService> = (state) =>
      Effect.gen(function* () {
        const surcharge = yield* SurchargeService;

        return Model.PricingState.make({
          currency: state.currency,
          lines: state.lines,
          adjustments: [
            ...state.adjustments,
            Model.Adjustment.make({
              id: "adj-surcharge",
              label: "Surcharge",
              amount: surcharge.amount,
            }),
          ],
          taxLines: state.taxLines,
          fees: state.fees,
          tips: state.tips,
          rounding: state.rounding,
        });
      });

    const state = makeState();
    const explicit = Pipeline.evaluate(rule, state);
    const reversed = Pipeline.evaluate(state, rule);
    const curried = Pipeline.evaluate(rule)(state);
    const provided = Effect.provideService(SurchargeService, { amount: makeMoney(75n) });
    const first = explicit.pipe(provided, Effect.runSync);
    const second = reversed.pipe(provided, Effect.runSync);
    const third = curried.pipe(provided, Effect.runSync);

    expect(Equal.equals(first, second)).toBe(true);
    expect(Equal.equals(first, third)).toBe(true);
    expect(first.adjustments[0].amount.amount).toBe(75n);
  });

  it("evaluates pure rules deterministically and idempotently", () => {
    const state = makeState();

    const rule = Rule.sequence(
      appendAdjustment("adj-1", "Coupon", 100n),
      Rule.forLines((line) => line),
    );

    const first = Pipeline.evaluatePure(rule, state);
    const second = Pipeline.evaluatePure(rule, state);
    const reversed = Pipeline.evaluatePure(state, rule);
    const curried = Pipeline.evaluatePure(rule)(state);

    expect(Equal.equals(first, second)).toBe(true);
    expect(Equal.equals(first, reversed)).toBe(true);
    expect(Equal.equals(first, curried)).toBe(true);
    expect(first.adjustments.length).toBe(1);
    expect(Equal.equals(state, makeState())).toBe(true);
  });
});
