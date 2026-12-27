import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact tax arithmetic
import * as AllocateApi from "./money/Allocate.ts";
import type { Currency } from "./money/Currency.ts";
import type {
  CurrencyMismatchError,
  InvalidRatiosError,
  InvalidScaleError,
} from "./money/Error.ts";
import * as Money from "./money/Money.ts";
import type { PricingRule } from "./Rule.ts";
import { AllocationRemainderPolicy, TaxRate, TaxResolver, type TaxContext } from "./Service.ts";

export { TaxRate };

export {
  ReverseChargeRegime,
  TaxAuditKind,
  TaxAuditRecord,
  TaxExemption,
  TaxExemptionScope,
} from "./Model.ts";

export type TaxRateInput = number | string | Rational.Rational;

export type TaxError = PricingError | InvalidRatiosError;

export interface InclusiveBreakdown {
  readonly net: Money.Money<string>;
  readonly tax: Money.Money<string>;
}

export interface ShelfPriceBreakdown extends InclusiveBreakdown {
  readonly shelfPrice: Money.Money<string>;
  readonly locked: boolean;
}

export interface TaxExemptionInput {
  readonly certificateId: string;
  readonly reason: string;
  readonly scope?: Model.TaxExemptionScope;
  readonly customerId?: string;
  readonly orderId?: string;
  readonly jurisdiction?: string;
  readonly customerVatId?: string;
  readonly supplierVatId?: string;
  readonly reverseCharge?: boolean;
  readonly regime?: Model.ReverseChargeRegime;
  readonly certificateType?: string;
  readonly issuedAt?: DateTime.Utc;
  readonly expiresAt?: DateTime.Utc;
}

export interface ReverseChargeInput {
  readonly certificateId: string;
  readonly regime: Model.ReverseChargeRegime;
  readonly customerVatId: string;
  readonly reason?: string;
  readonly scope?: Model.TaxExemptionScope;
  readonly customerId?: string;
  readonly orderId?: string;
  readonly jurisdiction?: string;
  readonly supplierVatId?: string;
  readonly issuedAt?: DateTime.Utc;
  readonly expiresAt?: DateTime.Utc;
}

export interface TaxRuleOptions {
  readonly exemption?: Model.TaxExemption;
  readonly reverseCharge?: ReverseChargeInput;
  readonly shelfPriceLocked?: boolean;
  readonly shelfPriceLock?: boolean;
  readonly mode?: "standard" | "shelf-price-locked";
  readonly asOf?: DateTime.Utc;
}

export interface TaxResolverRuleOptions extends TaxRuleOptions {
  readonly context?: Omit<TaxContext, "line">;
}

export type TaxRuleConfig = TaxRuleOptions | Model.TaxExemption;

const normalizeOptions = (config?: TaxRuleConfig): TaxRuleOptions => {
  if (config === undefined) {
    return {};
  }

  if (Schema.is(Model.TaxExemption)(config)) {
    return { exemption: config };
  }

  return config;
};

const shelfPriceIsLocked = (options: TaxRuleOptions): boolean =>
  options.shelfPriceLocked === true ||
  options.shelfPriceLock === true ||
  options.mode === "shelf-price-locked";

export const exemption = (input: TaxExemptionInput): Model.TaxExemption =>
  Model.TaxExemption.make({ ...input });

export const customerExemption = (input: Omit<TaxExemptionInput, "scope">): Model.TaxExemption =>
  exemption({ ...input, scope: "customer" });

export const orderExemption = (input: Omit<TaxExemptionInput, "scope">): Model.TaxExemption =>
  exemption({ ...input, scope: "order" });

export const reverseChargeExemption = (input: ReverseChargeInput): Model.TaxExemption => {
  const customerIdProps = input.customerId === undefined ? {} : { customerId: input.customerId };
  const orderIdProps = input.orderId === undefined ? {} : { orderId: input.orderId };

  const supplierVatIdProps =
    input.supplierVatId === undefined ? {} : { supplierVatId: input.supplierVatId };

  const issuedAtProps = input.issuedAt === undefined ? {} : { issuedAt: input.issuedAt };
  const expiresAtProps = input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt };

  return exemption({
    ...customerIdProps,
    ...orderIdProps,
    ...supplierVatIdProps,
    ...issuedAtProps,
    ...expiresAtProps,
    certificateId: input.certificateId,
    reason: input.reason ?? `reverse-charge-${input.regime}`,
    scope: input.scope ?? "customer",
    jurisdiction: input.jurisdiction ?? Str.toUpperCase(input.regime),
    customerVatId: input.customerVatId,
    reverseCharge: true,
    regime: input.regime,
    certificateType: "reverse-charge",
  });
};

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

export const shelfPriceInclusive = (
  shelfPrice: Money.Money<string>,
  rate: TaxRateInput,
): Effect.Effect<ShelfPriceBreakdown, CurrencyMismatchError> =>
  Effect.map(taxInclusive(shelfPrice, rate), (breakdown) => ({
    shelfPrice,
    net: breakdown.net,
    tax: breakdown.tax,
    locked: true,
  }));

export const shelfPriceLocked = shelfPriceInclusive;

export const lockedTaxInclusive = shelfPriceInclusive;

export const shelfPrice = shelfPriceInclusive;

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

const isDiscountableLine = (line: Model.LineItem): boolean => line.isDiscountable !== false;

const isTaxExemptLine = (line: Model.LineItem): boolean => line.isTaxExempt === true;

const lineWeights = (
  state: Model.PricingState,
  grosses: ReadonlyArray<Money.Money<string>>,
): ReadonlyArray<bigint> => {
  const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

  const weights = Array.map(state.lines, (line, index) => {
    if (!isDiscountableLine(line)) {
      return 0n;
    }

    const gross = grosses[index];

    if (gross === undefined) {
      return 0n;
    }

    return Money.abs(gross).amount * state.currency.base ** BigInt(maxScale - gross.scale);
  });

  const hasPositive = Array.some(weights, (weight) => weight > 0n);

  if (hasPositive) {
    return weights;
  }

  return Array.map(state.lines, (line) => (isDiscountableLine(line) ? 1n : 0n));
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

    const hasEligible = Array.some(weights, (weight) => weight > 0n);
    const shares = hasEligible ? yield* AllocateApi.allocate(orderTotal, weights, strategy) : [];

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
  taxAudit: ReadonlyArray<Model.TaxAuditRecord>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines,
    fees: state.fees,
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit,
  });

const isReverseChargeExemption = (value: Model.TaxExemption): boolean =>
  value.reverseCharge === true ||
  value.certificateType === "reverse-charge" ||
  Str.includes("reverse")(Str.toLowerCase(value.reason));

const jurisdictionRegime = (jurisdiction: string): Option.Option<Model.ReverseChargeRegime> => {
  const normalized = Str.toUpperCase(Str.trim(jurisdiction));

  if (
    normalized === "UK" ||
    normalized === "GB" ||
    Str.startsWith("GB-")(normalized) ||
    Str.includes("UNITED KINGDOM")(normalized)
  ) {
    return Option.some("uk");
  }

  if (normalized === "EU" || Str.startsWith("EU-")(normalized)) {
    return Option.some("eu");
  }

  return Option.none();
};

const reverseChargeRegime = (
  value: Model.TaxExemption,
  currency: Currency,
): Option.Option<Model.ReverseChargeRegime> => {
  if (!isReverseChargeExemption(value)) {
    return Option.none();
  }

  if (value.regime !== undefined) {
    return Option.some(value.regime);
  }

  if (value.jurisdiction !== undefined) {
    const inferred = jurisdictionRegime(value.jurisdiction);

    if (Option.isSome(inferred)) {
      return inferred;
    }
  }

  if (currency.code === "GBP") {
    return Option.some("uk");
  }

  return Option.some("eu");
};

const hasCustomerIdentity = (value: Model.TaxExemption): boolean =>
  value.customerId !== undefined || value.customerVatId !== undefined;

const isExemptionScopeValid = (value: Model.TaxExemption): boolean => {
  if (value.scope === "customer") {
    return hasCustomerIdentity(value) || value.orderId === undefined;
  }

  if (value.scope === "order") {
    return value.orderId !== undefined || !hasCustomerIdentity(value);
  }

  return true;
};

const isExemptionValid = (value: Model.TaxExemption, asOf?: DateTime.Utc): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    if (!isExemptionScopeValid(value)) {
      return false;
    }

    const hasTemporalBounds = value.expiresAt !== undefined || value.issuedAt !== undefined;

    if (!hasTemporalBounds) {
      return true;
    }

    const effectiveAsOf = asOf ?? (yield* DateTime.now);
    const instant = DateTime.toEpochMillis(effectiveAsOf);

    if (value.expiresAt !== undefined && DateTime.toEpochMillis(value.expiresAt) < instant) {
      return false;
    }

    if (value.issuedAt !== undefined && DateTime.toEpochMillis(value.issuedAt) > instant) {
      return false;
    }

    return true;
  });

const resolveExemption = (
  state: Model.PricingState,
  options?: TaxRuleOptions,
): Effect.Effect<Option.Option<Model.TaxExemption>> =>
  Effect.gen(function* () {
    const configured =
      options?.exemption ??
      (options?.reverseCharge === undefined
        ? undefined
        : reverseChargeExemption(options.reverseCharge));

    const candidate = configured ?? state.taxExemption;

    if (candidate === undefined) {
      return Option.none();
    }

    const valid = yield* isExemptionValid(candidate, options?.asOf);

    return valid ? Option.some(candidate) : Option.none();
  });

const lockRates = (
  rates: ReadonlyArray<TaxRate>,
  shelfPriceLocked: boolean,
): ReadonlyArray<TaxRate> =>
  shelfPriceLocked
    ? Array.map(rates, (rate) =>
        TaxRate.make({
          id: rate.id,
          name: rate.name,
          rate: rate.rate,
          included: true,
          compound: rate.compound,
        }),
      )
    : rates;

const auditRecord = (
  lineId: string,
  kind: Model.TaxAuditKind,
  reason: string,
  base: Money.Money<string>,
  amount: Money.Money<string>,
  exemptionValue?: Model.TaxExemption,
  regime?: Model.ReverseChargeRegime,
): Model.TaxAuditRecord =>
  Model.TaxAuditRecord.make({
    id: `${lineId}:${kind}`,
    kind,
    reason,
    rate: 0,
    base,
    amount,
    lineId,
    certificateId: exemptionValue?.certificateId,
    scope: exemptionValue?.scope,
    customerId: exemptionValue?.customerId,
    orderId: exemptionValue?.orderId,
    jurisdiction: exemptionValue?.jurisdiction,
    regime,
    customerVatId: exemptionValue?.customerVatId,
    supplierVatId: exemptionValue?.supplierVatId,
  });

const applyTaxRates = (
  state: Model.PricingState,
  ratesByLine: ReadonlyArray<ReadonlyArray<TaxRate>>,
  feeRates: ReadonlyArray<TaxRate>,
  options?: TaxRuleOptions,
): Effect.Effect<Model.PricingState, TaxError> =>
  Effect.gen(function* () {
    const grosses = yield* Effect.forEach(state.lines, Ledger.lineGross, { concurrency: 1 });
    const discounts = yield* lineDiscounts(state, grosses);
    const exemptionValue = yield* resolveExemption(state, options);

    const reverseCharge = Option.isSome(exemptionValue)
      ? reverseChargeRegime(exemptionValue.value, state.currency)
      : Option.none<Model.ReverseChargeRegime>();

    const shelfPriceLocked = shelfPriceIsLocked(options ?? {});

    const computed = yield* Effect.forEach(
      state.lines,
      (line, index) =>
        Effect.gen(function* () {
          const gross = grosses[index];
          const discount = discounts[index];

          if (gross === undefined || discount === undefined) {
            return { taxLines: [], audit: [] };
          }

          const afterDiscount = yield* Money.subtract(gross, discount);
          const zero = yield* Money.zero(gross.currency, gross.scale);
          const taxableAmount = Money.isNegative(afterDiscount) ? zero : afterDiscount;
          const lineExempt = isTaxExemptLine(line);
          const exempted = Option.isSome(exemptionValue) || lineExempt;
          const configuredRates = exempted ? [] : (ratesByLine[index] ?? []);
          const rates = lockRates(configuredRates, shelfPriceLocked);
          const entries = yield* computeLineTaxes(taxableAmount, rates);

          const taxLines = Array.map(entries, (entry) =>
            Model.TaxLine.make({
              id: `${line.id}:${entry.rate.id}`,
              name: entry.rate.name,
              rate: entry.rate.rate,
              base: entry.base,
              amount: entry.amount,
              included: entry.rate.included,
            }),
          );

          if (Option.isSome(exemptionValue)) {
            const value = exemptionValue.value;
            const regime = Option.getOrUndefined(reverseCharge);

            if (regime !== undefined) {
              return {
                taxLines,
                audit: [
                  auditRecord(
                    line.id,
                    "reverse-charge",
                    value.reason,
                    taxableAmount,
                    zero,
                    value,
                    regime,
                  ),
                ],
              };
            }

            return {
              taxLines,
              audit: [auditRecord(line.id, "exemption", value.reason, taxableAmount, zero, value)],
            };
          }

          if (lineExempt) {
            return {
              taxLines,
              audit: [auditRecord(line.id, "exemption", "line-tax-exempt", taxableAmount, zero)],
            };
          }

          return { taxLines, audit: [] };
        }),
      { concurrency: 1 },
    );

    const computedFees = yield* Effect.forEach(
      state.fees,
      (fee) =>
        Effect.gen(function* () {
          const exempted = Option.isSome(exemptionValue);
          const taxable = fee.isTaxable && Money.isPositive(fee.amount);

          if (!taxable) {
            return { taxLines: [], audit: [] };
          }

          const zero = yield* Money.zero(fee.amount.currency, fee.amount.scale);
          const configuredRates = exempted ? [] : feeRates;
          const rates = lockRates(configuredRates, shelfPriceLocked);
          const entries = yield* computeLineTaxes(fee.amount, rates);

          const taxLines = Array.map(entries, (entry) =>
            Model.TaxLine.make({
              id: `${fee.id}:${entry.rate.id}`,
              name: entry.rate.name,
              rate: entry.rate.rate,
              base: entry.base,
              amount: entry.amount,
              included: entry.rate.included,
            }),
          );

          if (Option.isSome(exemptionValue)) {
            const value = exemptionValue.value;
            const regime = Option.getOrUndefined(reverseCharge);

            if (regime !== undefined) {
              return {
                taxLines,
                audit: [
                  auditRecord(
                    fee.id,
                    "reverse-charge",
                    value.reason,
                    fee.amount,
                    zero,
                    value,
                    regime,
                  ),
                ],
              };
            }

            return {
              taxLines,
              audit: [auditRecord(fee.id, "exemption", value.reason, fee.amount, zero, value)],
            };
          }

          return { taxLines, audit: [] };
        }),
      { concurrency: 1 },
    );

    const lineTaxLines = Array.flatten(Array.map(computed, (entry) => entry.taxLines));
    const feeTaxLines = Array.flatten(Array.map(computedFees, (entry) => entry.taxLines));
    const taxLines = Array.appendAll(lineTaxLines, feeTaxLines);
    const lineAudit = Array.flatten(Array.map(computed, (entry) => entry.audit));
    const feeAudit = Array.flatten(Array.map(computedFees, (entry) => entry.audit));
    const taxAudit = Array.appendAll(lineAudit, feeAudit);

    return withTaxLines(state, taxLines, taxAudit);
  });

export const exempt =
  (exemptionValue: Model.TaxExemption): PricingRule<never, never, never> =>
  (state) =>
    Effect.succeed(
      Model.PricingState.make({
        currency: state.currency,
        lines: state.lines,
        adjustments: state.adjustments,
        taxLines: state.taxLines,
        fees: state.fees,
        tips: state.tips,
        rounding: state.rounding,
        taxExemption: exemptionValue,
        taxAudit: state.taxAudit,
      }),
    );

export const reverseCharge = (input: ReverseChargeInput): PricingRule<never, never, never> =>
  exempt(reverseChargeExemption(input));

export const reverseChargeRule = reverseCharge;

export const exemptionRule = exempt;

export const rule =
  (taxTable: TaxTable, config?: TaxRuleConfig): PricingRule<never, TaxError, never> =>
  (state) => {
    const options = normalizeOptions(config);

    const ratesByLine = Array.map(state.lines, (line) =>
      isTaxExemptLine(line) ? [] : ratesFor(taxTable, Option.fromUndefinedOr(line.taxCategory)),
    );

    return applyTaxRates(state, ratesByLine, ratesFor(taxTable, Option.none()), options);
  };

export const flatRule =
  (rates: ReadonlyArray<TaxRate>, options?: TaxRuleOptions): PricingRule<never, TaxError, never> =>
  (state) =>
    applyTaxRates(
      state,
      Array.map(state.lines, (line) => (isTaxExemptLine(line) ? [] : rates)),
      rates,
      options,
    );

const resolverBaseContext = (options?: TaxResolverRuleOptions): TaxContext => {
  const configured = options?.context;
  const asOf = configured?.asOf ?? options?.asOf;

  const jurisdiction =
    configured?.jurisdiction === undefined ? {} : { jurisdiction: configured.jurisdiction };

  const region = configured?.region === undefined ? {} : { region: configured.region };

  const customerTaxId =
    configured?.customerTaxId === undefined ? {} : { customerTaxId: configured.customerTaxId };

  const metadata = configured?.metadata === undefined ? {} : { metadata: configured.metadata };

  const asOfProps = asOf === undefined ? {} : { asOf };

  return { ...jurisdiction, ...region, ...customerTaxId, ...metadata, ...asOfProps };
};

const resolverLineContext = (base: TaxContext, line: Model.LineItem): TaxContext => {
  const lineBase = { id: line.id, name: line.name };
  const withSku = line.sku === undefined ? lineBase : { ...lineBase, sku: line.sku };

  const withCategory =
    line.taxCategory === undefined ? withSku : { ...withSku, taxCategory: line.taxCategory };

  return { ...base, line: withCategory };
};

export const layerFromTable = (taxTable: TaxTable): Layer.Layer<TaxResolver> =>
  Layer.succeed(TaxResolver, {
    resolve: (category) => Effect.succeed(ratesFor(taxTable, category)),
  });

export const layerFromFn = (
  resolve: (
    category: Option.Option<string>,
    context?: TaxContext,
  ) => Effect.Effect<ReadonlyArray<TaxRate>>,
): Layer.Layer<TaxResolver> => Layer.succeed(TaxResolver, { resolve });

export const fromResolverWith =
  (options?: TaxResolverRuleOptions): PricingRule<never, TaxError, TaxResolver> =>
  (state) =>
    Effect.gen(function* () {
      const resolver = yield* TaxResolver;
      const baseContext = resolverBaseContext(options);

      const ratesByLine = yield* Effect.forEach(
        state.lines,
        (line) =>
          isTaxExemptLine(line)
            ? Effect.succeed<ReadonlyArray<TaxRate>>([])
            : resolver.resolve(
                Option.fromUndefinedOr(line.taxCategory),
                resolverLineContext(baseContext, line),
              ),
        { concurrency: 1 },
      );

      const feeRates = yield* resolver.resolve(Option.none(), baseContext);

      return yield* applyTaxRates(state, ratesByLine, feeRates, options);
    });

export const fromResolver: PricingRule<never, TaxError, TaxResolver> = fromResolverWith();
