// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact tax arithmetic
import * as AllocateApi from "@recipt/money/Allocate";
import type { Currency } from "@recipt/money/Currency";
import type {
  CurrencyMismatchError,
  InvalidRatiosError,
  InvalidScaleError,
} from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import type { PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import type { PricingRule } from "./Rule.ts";
import { AllocationRemainderPolicy, TaxRate, TaxResolver } from "./Service.ts";

export { TaxRate };

export type TaxRateInput = number | string | Rational.Rational;

export type TaxError = PricingError | InvalidRatiosError;

export interface InclusiveBreakdown {
  readonly net: Money.Money<string>;
  readonly tax: Money.Money<string>;
}

export class TaxCategory extends Schema.Class<TaxCategory, { readonly brand: unique symbol }>(
  "TaxCategory",
)({
  id: Schema.String,
  rates: Schema.Array(TaxRate),
}) {}

export class TaxTable extends Schema.Class<TaxTable, { readonly brand: unique symbol }>("TaxTable")(
  {
    categories: Schema.Array(TaxCategory),
    defaultCategory: Schema.optionalKey(Schema.String),
  },
) {}

interface ComputedTax {
  readonly rate: TaxRate;
  readonly base: Money.Money<string>;
  readonly amount: Money.Money<string>;
}

export const exclusiveRate = (id: string, name: string, rate: number, compound = false): TaxRate =>
  TaxRate.make({
    id,
    name,
    rate,
    included: false,
    compound,
  });

export const inclusiveRate = (id: string, name: string, rate: number, compound = false): TaxRate =>
  TaxRate.make({
    id,
    name,
    rate,
    included: true,
    compound,
  });

export const category = (id: string, rates: ReadonlyArray<TaxRate>): TaxCategory =>
  TaxCategory.make({ id, rates });

export const table = (categories: ReadonlyArray<TaxCategory>, defaultCategory?: string): TaxTable =>
  defaultCategory === undefined
    ? TaxTable.make({ categories })
    : TaxTable.make({ categories, defaultCategory });

const toRational = (input: TaxRateInput): Rational.Rational => {
  if (Rational.isRational(input)) {
    return input;
  }

  if (Predicate.isNumber(input)) {
    return Rational.fromBigDecimal(BigDecimal.fromNumberUnsafe(input));
  }

  return Rational.fromStringUnsafe(input);
};

export const ratesFor = (
  table: TaxTable,
  category: Option.Option<string>,
): ReadonlyArray<TaxRate> => {
  if (Option.isSome(category)) {
    const matched = Array.findFirst(table.categories, (entry) => entry.id === category.value);

    if (Option.isSome(matched)) {
      return matched.value.rates;
    }
  }

  if (table.defaultCategory !== undefined) {
    const fallback = Array.findFirst(
      table.categories,
      (entry) => entry.id === table.defaultCategory,
    );

    if (Option.isSome(fallback)) {
      return fallback.value.rates;
    }
  }

  return [];
};

export const taxExclusive = (
  base: Money.Money<string>,
  rate: TaxRateInput,
): Effect.Effect<Money.Money<string>, never> => Money.multiply(base, toRational(rate));

export const taxInclusive = (
  gross: Money.Money<string>,
  rate: TaxRateInput,
): Effect.Effect<InclusiveBreakdown, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const rational = toRational(rate);

    const fraction = Rational.makeUnsafe(
      rational.numerator,
      rational.numerator + rational.denominator,
    );

    const tax = yield* Money.multiply(gross, fraction);
    const net = yield* Money.subtract(gross, tax);

    return { net, tax };
  });

const sumMoney = (
  currency: Currency,
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);

    return yield* Effect.reduce(
      amounts,
      () => zero,
      (total, amount) => Money.add(total, amount),
    );
  });

interface TaxAccumulator {
  readonly priorTaxes: Money.Money<string>;
  readonly entries: ReadonlyArray<ComputedTax>;
}

const emptyAccumulator = (priorTaxes: Money.Money<string>): TaxAccumulator => ({
  priorTaxes,
  entries: [],
});

const computeInclusiveTaxes = (
  gross: Money.Money<string>,
  rates: ReadonlyArray<TaxRate>,
): Effect.Effect<ReadonlyArray<ComputedTax>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    if (rates.length === 0) {
      return [];
    }

    const coefficients: Array<Rational.Rational> = [];
    let taxCoefficientSum = Rational.fromBigInt(0n);

    for (const rate of rates) {
      const rational = toRational(rate.rate);

      const baseFactor = rate.compound
        ? Rational.sum(Rational.fromBigInt(1n), taxCoefficientSum)
        : Rational.fromBigInt(1n);

      const coefficient = Rational.multiply(rational, baseFactor);

      coefficients.push(coefficient);
      taxCoefficientSum = Rational.sum(taxCoefficientSum, coefficient);
    }

    const totalFactor = Rational.sum(Rational.fromBigInt(1n), taxCoefficientSum);

    const amounts = yield* Effect.forEach(
      rates,
      (_, index) => {
        const coefficient = coefficients[index];

        if (coefficient === undefined) {
          return Effect.succeed(gross);
        }

        return Money.multiply(gross, Rational.divideUnsafe(coefficient, totalFactor));
      },
      { concurrency: 1 },
    );

    const totalTax = yield* sumMoney(gross.currency, amounts);
    const net = yield* Money.subtract(gross, totalTax);
    const zero = yield* Money.zero(gross.currency, gross.scale);

    const result = yield* Effect.reduce(
      rates,
      () => emptyAccumulator(zero),
      (accumulator, rate, index) =>
        Effect.gen(function* () {
          const amount = amounts[index];

          if (amount === undefined) {
            return accumulator;
          }

          const base = rate.compound ? yield* Money.add(net, accumulator.priorTaxes) : net;
          const priorTaxes = yield* Money.add(accumulator.priorTaxes, amount);

          return {
            priorTaxes,
            entries: Array.append(accumulator.entries, { rate, base, amount }),
          };
        }),
    );

    return result.entries;
  });

const computeExclusiveTaxes = (
  baseAmount: Money.Money<string>,
  rates: ReadonlyArray<TaxRate>,
): Effect.Effect<ReadonlyArray<ComputedTax>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    if (rates.length === 0) {
      return [];
    }

    const zero = yield* Money.zero(baseAmount.currency, baseAmount.scale);

    const result = yield* Effect.reduce(
      rates,
      () => emptyAccumulator(zero),
      (accumulator, rate) =>
        Effect.gen(function* () {
          const base = rate.compound
            ? yield* Money.add(baseAmount, accumulator.priorTaxes)
            : baseAmount;

          const amount = yield* Money.multiply(base, toRational(rate.rate));
          const priorTaxes = yield* Money.add(accumulator.priorTaxes, amount);

          return {
            priorTaxes,
            entries: Array.append(accumulator.entries, { rate, base, amount }),
          };
        }),
    );

    return result.entries;
  });

const computeLineTaxes = (
  amount: Money.Money<string>,
  rates: ReadonlyArray<TaxRate>,
): Effect.Effect<ReadonlyArray<ComputedTax>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const activeRates = Array.filter(rates, (rate) => !Rational.isZero(toRational(rate.rate)));
    const includedRates = Array.filter(activeRates, (rate) => rate.included);
    const exclusiveRates = Array.filter(activeRates, (rate) => !rate.included);
    const included = yield* computeInclusiveTaxes(amount, includedRates);

    const includedTotal = yield* sumMoney(
      amount.currency,
      Array.map(included, (entry) => entry.amount),
    );

    const net = yield* Money.subtract(amount, includedTotal);
    const exclusive = yield* computeExclusiveTaxes(net, exclusiveRates);

    return Array.appendAll(included, exclusive);
  });

const lineWeights = (
  state: Model.PricingState,
  grosses: ReadonlyArray<Money.Money<string>>,
): ReadonlyArray<bigint> => {
  const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

  const weights = Array.map(
    grosses,
    (gross) => Money.abs(gross).amount * state.currency.base ** BigInt(maxScale - gross.scale),
  );

  const hasPositive = Array.some(weights, (weight) => weight > 0n);

  return hasPositive ? weights : Array.map(state.lines, () => 1n);
};

const lineDiscounts = (
  state: Model.PricingState,
  grosses: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<
  ReadonlyArray<Money.Money<string>>,
  CurrencyMismatchError | InvalidRatiosError | InvalidScaleError
> =>
  Effect.gen(function* () {
    if (state.lines.length === 0) {
      return [];
    }

    const strategy = yield* AllocationRemainderPolicy;
    const weights = lineWeights(state, grosses);

    const orderAdjustments = Array.filter(
      state.adjustments,
      (adjustment) => adjustment.lineId === undefined,
    );

    const orderTotal = yield* sumMoney(
      state.currency,
      Array.map(orderAdjustments, (adjustment) => adjustment.amount),
    );

    const shares = yield* AllocateApi.allocate(orderTotal, weights, strategy);

    return yield* Effect.forEach(
      state.lines,
      (line, index) =>
        Effect.gen(function* () {
          const directAdjustments = Array.filter(
            state.adjustments,
            (adjustment) => adjustment.lineId === line.id,
          );

          const directTotal = yield* sumMoney(
            state.currency,
            Array.map(directAdjustments, (adjustment) => adjustment.amount),
          );

          const share = shares[index];

          if (share === undefined) {
            const zeroShare = yield* Money.zero(state.currency);

            return yield* Money.add(directTotal, zeroShare);
          }

          return yield* Money.add(directTotal, share);
        }),
      { concurrency: 1 },
    );
  });

const withTaxLines = (
  state: Model.PricingState,
  taxLines: ReadonlyArray<Model.TaxLine>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines,
    fees: state.fees,
    tips: state.tips,
    rounding: state.rounding,
  });

const applyTaxRates = (
  state: Model.PricingState,
  ratesByLine: ReadonlyArray<ReadonlyArray<TaxRate>>,
): Effect.Effect<Model.PricingState, TaxError> =>
  Effect.gen(function* () {
    const grosses = yield* Effect.forEach(state.lines, Ledger.lineGross, { concurrency: 1 });
    const discounts = yield* lineDiscounts(state, grosses);

    const computed = yield* Effect.forEach(
      state.lines,
      (line, index) =>
        Effect.gen(function* () {
          const gross = grosses[index];
          const discount = discounts[index];

          if (gross === undefined || discount === undefined) {
            return [];
          }

          const afterDiscount = yield* Money.subtract(gross, discount);
          const zero = yield* Money.zero(gross.currency, gross.scale);
          const taxableAmount = Money.isNegative(afterDiscount) ? zero : afterDiscount;
          const rates = ratesByLine[index] ?? [];
          const entries = yield* computeLineTaxes(taxableAmount, rates);

          return Array.map(entries, (entry) =>
            Model.TaxLine.make({
              id: `${line.id}:${entry.rate.id}`,
              name: entry.rate.name,
              rate: entry.rate.rate,
              base: entry.base,
              amount: entry.amount,
              included: entry.rate.included,
            }),
          );
        }),
      { concurrency: 1 },
    );

    return withTaxLines(state, Array.flatten(computed));
  });

export const rule =
  (taxTable: TaxTable): PricingRule<never, TaxError, never> =>
  (state) => {
    const ratesByLine = Array.map(state.lines, (line) =>
      ratesFor(taxTable, Option.fromUndefinedOr(line.taxCategory)),
    );

    return applyTaxRates(state, ratesByLine);
  };

export const flatRule =
  (rates: ReadonlyArray<TaxRate>): PricingRule<never, TaxError, never> =>
  (state) =>
    applyTaxRates(
      state,
      Array.map(state.lines, () => rates),
    );

export const fromResolver: PricingRule<never, TaxError, TaxResolver> = (state) =>
  Effect.gen(function* () {
    const resolver = yield* TaxResolver;

    const ratesByLine = yield* Effect.forEach(
      state.lines,
      (line) => resolver.resolve(Option.fromUndefinedOr(line.taxCategory)),
      { concurrency: 1 },
    );

    return yield* applyTaxRates(state, ratesByLine);
  });
