import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Rational from "effect/Rational";
import { describe, expect, test } from "vitest";
import * as Accounting from "../src/Accounting.ts";
import * as Discount from "../src/Discount.ts";
import * as Ledger from "../src/Ledger.ts";
import * as Model from "../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact benchmark arithmetic
import { USD } from "../src/money/currencies/USD.ts";
import type { Currency } from "../src/money/Currency.ts";
import * as Money from "../src/money/Money.ts";
import * as Pipeline from "../src/Pipeline.ts";
import * as Rule from "../src/Rule.ts";
import * as Spec from "../src/Spec.ts";
import * as Split from "../src/Split.ts";
import * as Tax from "../src/Tax.ts";
import * as Tender from "../src/Tender.ts";
import * as Count from "../src/units/Count.ts";

const sizes: ReadonlyArray<number> = [10, 100, 1_000];

const benchmarkOptions = (size: number) =>
  size === 1_000
    ? { time: 50, iterations: 8, warmupTime: 0, warmupIterations: 1 }
    : { time: 250, warmupTime: 50 };

const runEffect = <A, E>(effect: Effect.Effect<A, E>): A =>
  Exit.match(Effect.runSyncExit(effect), {
    onSuccess: (value) => value,
    onFailure: (cause) => {
      throw new Error("Benchmark effect failed", { cause });
    },
  });

const makeMoney = (amount: bigint, currency: Currency = USD): Money.Money<string> =>
  runEffect(Money.make(currency, amount, 2));

const standardRates: ReadonlyArray<Tax.TaxRate> = [
  Tax.exclusiveRate("gst", "GST", 0.05),
  Tax.exclusiveRate("qst", "QST", 0.075, true),
  Tax.exclusiveRate("city", "City", 0.02, true),
];

const reducedRates: ReadonlyArray<Tax.TaxRate> = [
  Tax.exclusiveRate("gst", "GST", 0.05),
  Tax.exclusiveRate("qst", "QST", 0.075, true),
];

const taxTable = Tax.table(
  [Tax.category("standard", standardRates), Tax.category("reduced", reducedRates)],
  "standard",
);

const volumeTiers: ReadonlyArray<Spec.VolumeTier> = [
  { minimumQuantity: 2, percent: 5 },
  { minimumQuantity: 4, percent: 10 },
];

const pricingRule = Rule.sequence([
  Discount.tieredVolume(volumeTiers, "Volume", "volume"),
  Discount.proRata(Discount.orderPercent(10, "Order", "order-percent")),
  Tax.rule(taxTable),
]);

const makeLine = (index: number): Model.LineItem =>
  Model.LineItem.make({
    id: `line-${index + 1}`,
    name: `Item ${index + 1}`,
    quantity: Count.each((index % 4) + 1),
    unitPrice: makeMoney(500n + BigInt((index % 19) + 1) * 125n),
    modifiers: [],
    taxCategory: index % 3 === 0 ? "reduced" : "standard",
  });

const makeState = (size: number): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: Array.makeBy(size, makeLine),
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const shareWeights: ReadonlyArray<Spec.PercentInput> = [1, "1/2", "1/3", 2];

const shareWeight = (index: number): Spec.PercentInput =>
  shareWeights[index % shareWeights.length] ?? 1;

const makeSplitGroups = (lines: ReadonlyArray<Model.LineItem>): ReadonlyArray<Split.SplitGroup> =>
  Array.makeBy(4, (seat) => {
    const shares = Array.flatMap(lines, (line, index) => {
      if (index % 4 === seat) {
        return [Split.share(line.id, shareWeight(index))];
      }

      if (index % 11 === 0 && (index + 1) % 4 === seat) {
        return [Split.share(line.id, "1/7")];
      }

      return [];
    });

    return Split.groupWithShares(`seat-${seat + 1}`, shares);
  });

const snapshotOf = (state: Model.PricingState, totals: Model.Totals): Model.ReceiptSnapshot =>
  Model.ReceiptSnapshot.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines: state.taxLines,
    fees: state.fees,
    tips: state.tips,
    rounding: state.rounding,
    totals,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const runPricing = (state: Model.PricingState) => Pipeline.evaluate(pricingRule, state);

const runFullCheckout = (state: Model.PricingState, groups: ReadonlyArray<Split.SplitGroup>) =>
  Effect.gen(function* () {
    const evaluated = yield* Pipeline.evaluate(pricingRule, state);
    const totals = yield* Ledger.totals(evaluated);
    const receipt = snapshotOf(evaluated, totals);

    yield* Split.bySeat(receipt, groups);

    const settlement = yield* Tender.settle(receipt, [
      Tender.Card.make({ id: "card-1", amount: totals.grandTotal }),
    ]);

    return yield* Accounting.toJournalEntries(receipt, settlement, Accounting.defaultAccounts);
  });

const makeHarness = (size: number) => {
  const state = makeState(size);
  const groups = makeSplitGroups(state.lines);
  const pricing = runPricing(state);
  const evaluated = runEffect(pricing);
  const receipt = snapshotOf(evaluated, runEffect(Ledger.totals(evaluated)));

  const settlement = runEffect(
    Tender.settle(receipt, [Tender.Card.make({ id: "card-1", amount: receipt.totals.grandTotal })]),
  );

  return {
    pricing,
    split: Split.bySeat(receipt, groups),
    accounting: Accounting.toJournalEntries(receipt, settlement, Accounting.defaultAccounts),
    full: runFullCheckout(state, groups),
  };
};

interface CoefficientAccumulator {
  readonly sum: Rational.Rational;
  readonly coefficients: ReadonlyArray<Rational.Rational>;
}

interface TaxCoefficientSet {
  readonly coefficients: ReadonlyArray<Rational.Rational>;
  readonly totalFactor: Rational.Rational;
}

const taxCoefficients = (rates: ReadonlyArray<Tax.TaxRate>): TaxCoefficientSet => {
  const initial: CoefficientAccumulator = {
    sum: Rational.fromBigInt(0n),
    coefficients: [],
  };

  const accumulated = Array.reduce(rates, initial, (accumulator, rate) => {
    const rational = Spec.toRational(rate.rate);

    const baseFactor = rate.compound
      ? Rational.sum(Rational.fromBigInt(1n), accumulator.sum)
      : Rational.fromBigInt(1n);

    const coefficient = Rational.multiply(rational, baseFactor);

    return {
      sum: Rational.sum(accumulator.sum, coefficient),
      coefficients: Array.append(accumulator.coefficients, coefficient),
    };
  });

  return {
    coefficients: accumulated.coefficients,
    totalFactor: Rational.sum(Rational.fromBigInt(1n), accumulated.sum),
  };
};

const maxDenominator = (values: ReadonlyArray<Rational.Rational>): bigint =>
  Array.reduce(values, 0n, (max, value) => (value.denominator > max ? value.denominator : max));

const splitGroupDenominators = (groups: ReadonlyArray<Split.SplitGroup>): ReadonlyArray<bigint> =>
  Array.map(groups, (group) => {
    const weight = Array.reduce(group.shares ?? [], Rational.fromBigInt(0n), (sum, lineShare) =>
      Rational.sum(sum, Spec.toRational(lineShare.weight)),
    );

    return weight.denominator;
  });

describe("pricing benchmarks", () => {
  test("keeps rational denominators bounded", () => {
    const standard = taxCoefficients(standardRates);
    const reduced = taxCoefficients(reducedRates);

    const taxDenominator = maxDenominator([
      ...standard.coefficients,
      standard.totalFactor,
      ...reduced.coefficients,
      reduced.totalFactor,
    ]);

    const groups = makeSplitGroups(makeState(100).lines);

    const splitDenominator = Array.reduce(splitGroupDenominators(groups), 0n, (max, value) =>
      value > max ? value : max,
    );

    expect(taxDenominator).toBeLessThanOrEqual(100_000n);
    expect(splitDenominator).toBeLessThanOrEqual(100n);
  });

  for (const size of sizes) {
    test(`${size}-line cart and check`, ({ bench }) => {
      const harness = makeHarness(size);
      const latencyLimitMs = size === 1_000 ? 1_000 : 10;

      return bench
        .compare(
          bench(`${size}-line pricing pipeline`, () => {
            runEffect(harness.pricing);
          }),
          bench(`${size}-line split`, () => {
            runEffect(harness.split);
          }),
          bench(`${size}-line accounting`, () => {
            runEffect(harness.accounting);
          }),
          bench(`${size}-line full checkout`, () => {
            runEffect(harness.full);
          }),
          benchmarkOptions(size),
        )
        .then((results) => {
          const pricing = results.get(`${size}-line pricing pipeline`);

          expect(pricing.latency.mean).toBeLessThan(latencyLimitMs);
        });
    });
  }
});
