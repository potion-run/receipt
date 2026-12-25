import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as Discount from "../../src/Discount.ts";
import * as Fee from "../../src/Fee.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import type { RemainderStrategy } from "../../src/money/Allocate.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Rule from "../../src/Rule.ts";
import * as Tax from "../../src/Tax.ts";
import * as Tip from "../../src/Tip.ts";
import * as Count from "../../src/units/Count.ts";

interface RawLine {
  readonly unitPrice: bigint;
  readonly quantity: number;
}

interface ConservationCase {
  readonly lines: ReadonlyArray<RawLine>;
  readonly discount: bigint;
  readonly feePercent: number;
  readonly taxRate: number;
  readonly rounding: bigint;
}

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const unitPriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 20000n })),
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
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n })),
);

const positiveDiscountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 5000n })),
);

const feePercentArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 25 })),
);

const roundingArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -50n, maximum: 50n })),
);

const tipAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 2000n })),
);

const taxRates: ReadonlyArray<number> = [0, 0.05, 0.0825, 0.1, 0.2];

const taxRateArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: taxRates.length - 1 })),
  ),
  (index) => taxRates[index],
);

const strategies: ReadonlyArray<RemainderStrategy> = [
  "first",
  "last",
  "largest-remainder",
  "highest-value",
];

const strategyArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: strategies.length - 1 })),
  ),
  (index) => strategies[index],
);

const conservationArb: Arbitrary.Arbitrary<ConservationCase> = Arbitrary.map(
  Arbitrary.all([linesArb, discountArb, feePercentArb, taxRateArb, roundingArb]),
  ([lines, discount, feePercent, taxRate, rounding]) => ({
    lines,
    discount,
    feePercent,
    taxRate,
    rounding,
  }),
);

const makeLines = (rawLines: ReadonlyArray<RawLine>): ReadonlyArray<Model.LineItem> =>
  Array.map(rawLines, (raw, index) =>
    Model.LineItem.make({
      id: `line-${index + 1}`,
      name: `Item ${index + 1}`,
      quantity: Count.each(raw.quantity),
      unitPrice: money(raw.unitPrice),
      modifiers: [],
    }),
  );

const makeState = (rawLines: ReadonlyArray<RawLine>, rounding: bigint): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: makeLines(rawLines),
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [
      Model.RoundingLine.make({
        id: "rounding",
        amount: money(rounding),
      }),
    ],
  });

const taxTableFor = (rate: number): Tax.TaxTable =>
  Tax.table(
    [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", rate)])],
    "standard",
  );

const conservedGrandTotal = (totals: Model.Totals) =>
  Effect.gen(function* () {
    const afterDiscounts = yield* Money.subtract(totals.gross, totals.discounts);
    const afterFees = yield* Money.add(afterDiscounts, totals.fees);
    const afterTax = yield* Money.add(afterFees, totals.tax);
    const afterRounding = yield* Money.add(afterTax, totals.rounding);

    return yield* Money.add(afterRounding, totals.tip);
  });

const relabelLine = (line: Model.LineItem, index: number): Model.LineItem =>
  Model.LineItem.make({
    id: line.id,
    name: `${line.id} normalized at ${index}`,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    modifiers: line.modifiers,
  });

const pureRule: Rule.PricingRule<never, never, never> = Rule.sequence([
  Rule.identity,
  Rule.when((state) => state.lines.length > 0, Rule.forLines(relabelLine)),
]);

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 40,
      seed: "recipt-core-pricing",
    }),
  );

  expect(result._tag).toBe("Passed");
};

describe("core pricing property invariants", () => {
  it("conserves gross - discounts + fees + tax + rounding === grandTotal", () => {
    runProperty(conservationArb, (raw) =>
      Effect.gen(function* () {
        const initial = makeState(raw.lines, raw.rounding);

        const rule = Rule.sequence([
          Discount.proRata(Discount.fixed(money(raw.discount), "Order discount", "order-discount")),
          Fee.percent(raw.feePercent, "Service fee", false, false, "fee"),
          Tax.rule(taxTableFor(raw.taxRate)),
        ]);

        const evaluated = yield* Pipeline.evaluate(rule, initial);
        const totals = yield* Ledger.totals(evaluated);
        const expected = yield* conservedGrandTotal(totals);

        return (
          Money.equal(expected, totals.grandTotal) &&
          totals.tip.amount === 0n &&
          Equal.equals(initial, makeState(raw.lines, raw.rounding))
        );
      }),
    );
  });

  it("includes tips in money conservation", () => {
    runProperty(Arbitrary.all([conservationArb, tipAmountArb]), ([raw, tipAmount]) =>
      Effect.gen(function* () {
        const initial = makeState(raw.lines, raw.rounding);

        const rule = Rule.sequence([
          Discount.proRata(Discount.fixed(money(raw.discount), "Order discount", "order-discount")),
          Fee.percent(raw.feePercent, "Service fee", false, false, "fee"),
          Tax.rule(taxTableFor(raw.taxRate)),
          Tip.fixed(money(tipAmount), "tip"),
        ]);

        const evaluated = yield* Pipeline.evaluate(rule, initial);
        const totals = yield* Ledger.totals(evaluated);
        const expected = yield* conservedGrandTotal(totals);

        return Money.equal(expected, totals.grandTotal) && totals.tip.amount === tipAmount;
      }),
    );
  });

  it("allocates order discounts pro-rata with line shares summing to the discount", () => {
    runProperty(
      Arbitrary.all([linesArb, positiveDiscountArb, strategyArb]),
      ([lines, discount, strategy]) =>
        Effect.gen(function* () {
          const initial = makeState(lines, 0n);

          const rule = Discount.proRata(
            Discount.fixed(money(discount), "Order discount", "order-discount"),
            strategy,
          );

          const evaluated = yield* Pipeline.evaluate(rule, initial);
          const totals = yield* Ledger.totals(evaluated);

          const assigned = Array.reduce(
            evaluated.adjustments,
            0n,
            (total, adjustment) => total + adjustment.amount.amount,
          );

          const allLineScoped = Array.every(
            evaluated.adjustments,
            (adjustment) => adjustment.lineId !== undefined,
          );

          return (
            evaluated.adjustments.length > 0 &&
            allLineScoped &&
            assigned === discount &&
            totals.discounts.amount === discount &&
            Equal.equals(initial, makeState(lines, 0n))
          );
        }),
    );
  });

  it("never exceeds the lower candidate total with bestOf", () => {
    runProperty(
      Arbitrary.all([linesArb, discountArb, discountArb]),
      ([lines, firstDiscount, secondDiscount]) =>
        Effect.gen(function* () {
          const initial = makeState(lines, 0n);
          const firstRule = Discount.fixed(money(firstDiscount), "First discount", "first");
          const secondRule = Discount.fixed(money(secondDiscount), "Second discount", "second");
          const firstState = yield* Pipeline.evaluate(firstRule, initial);
          const secondState = yield* Pipeline.evaluate(secondRule, initial);
          const firstTotal = yield* Ledger.grandTotal(firstState);
          const secondTotal = yield* Ledger.grandTotal(secondState);
          const best = yield* Pipeline.evaluate(Rule.bestOf(firstRule, secondRule), initial);
          const bestTotal = yield* Ledger.grandTotal(best);
          const belowFirst = yield* Money.lessThanOrEqual(bestTotal, firstTotal);
          const belowSecond = yield* Money.lessThanOrEqual(bestTotal, secondTotal);

          return belowFirst && belowSecond && Equal.equals(initial, makeState(lines, 0n));
        }),
    );
  });

  it("evaluates pure pipelines deterministically and idempotently", () => {
    runProperty(linesArb, (lines) => {
      const initial = makeState(lines, 0n);
      const twin = makeState(lines, 0n);
      const first = Pipeline.evaluatePure(pureRule, initial);
      const second = Pipeline.evaluatePure(pureRule, initial);
      const reversed = Pipeline.evaluatePure(initial, pureRule);
      const curried = Pipeline.evaluatePure(initial)(pureRule);
      const repeated = Pipeline.evaluatePure(pureRule, first);

      return (
        !Equal.equals(first, initial) &&
        Equal.equals(first, second) &&
        Equal.equals(first, reversed) &&
        Equal.equals(first, curried) &&
        Equal.equals(first, repeated) &&
        Equal.equals(initial, twin)
      );
    });
  });
});
