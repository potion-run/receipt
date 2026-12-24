// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact shipping arithmetic
import * as AllocateApi from "@recipt/money/Allocate";
import type { InvalidRatiosError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Length from "@recipt/units/Length";
import * as Mass from "@recipt/units/Mass";
import * as Quantity from "@recipt/units/Quantity";
import * as Rate from "@recipt/units/Rate";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import * as Rule from "./Rule.ts";
import { AllocationRemainderPolicy } from "./Service.ts";
import { toRate, toRational, type PercentInput } from "./Spec.ts";
import * as Trace from "./Trace.ts";

export const FulfillmentType = Schema.Literals(["ship", "pickup", "digital"]);

export type FulfillmentType = typeof FulfillmentType.Type;

export const ThresholdMode = Schema.Literals(["pre-discount", "post-discount"]);

export type ThresholdMode = typeof ThresholdMode.Type;

export const shippingFeePrefix = "shipping:";

const defaultVolumetricDivisor = 5000;

export class ShipmentDimensions extends Schema.Class<
  ShipmentDimensions,
  { readonly brand: unique symbol }
>("ShipmentDimensions")({
  length: Quantity.Schema,
  width: Quantity.Schema,
  height: Quantity.Schema,
}) {}

export class Shipment extends Schema.Class<Shipment, { readonly brand: unique symbol }>("Shipment")(
  {
    id: Schema.String,
    type: FulfillmentType,
    lineIds: Schema.Array(Schema.String),
    weight: Schema.optionalKey(Quantity.Schema),
    dimensions: Schema.optionalKey(ShipmentDimensions),
    method: Schema.optionalKey(Schema.String),
    isTaxable: Schema.optionalKey(Schema.Boolean),
  },
) {
  get fulfillmentType(): FulfillmentType {
    return this.type;
  }
}

export class WeightRate extends Schema.Class<WeightRate, { readonly brand: unique symbol }>(
  "WeightRate",
)({
  id: Schema.String,
  name: Schema.String,
  baseFee: Money.Schema,
  perKilogram: Money.Schema,
  freeWeight: Schema.optionalKey(Quantity.Schema),
}) {}

export class VolumetricRate extends Schema.Class<VolumetricRate, { readonly brand: unique symbol }>(
  "VolumetricRate",
)({
  id: Schema.String,
  name: Schema.String,
  baseFee: Money.Schema,
  perKilogram: Money.Schema,
  divisor: Schema.optionalKey(Schema.Finite),
  freeWeight: Schema.optionalKey(Quantity.Schema),
}) {}

export type ShipmentError = PricingError | InvalidRatiosError;

export type ShippingCalculator = (
  shipment: Shipment,
) => Effect.Effect<Money.Money<string>, ShipmentError>;

export interface FeeOptions {
  readonly feePrefix?: string;
  readonly isTaxable?: boolean;
}

export interface FreeShippingOptions extends FeeOptions {
  readonly id?: string;
  readonly label?: string;
  readonly mode?: ThresholdMode;
}

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const massInKilograms = (
  field: string,
  quantity: Quantity.Quantity<string>,
): Effect.Effect<Rational.Rational, InvalidPricingStateError> =>
  Effect.gen(function* () {
    if (quantity.dimension !== "Mass") {
      return yield* invalid(field, "Expected Mass quantity");
    }

    const base = Quantity.toBase(quantity);

    if (Rational.isNegative(base)) {
      return yield* invalid(field, "Mass must be non-negative");
    }

    return Rational.divideUnsafe(base, Mass.kilogram.factor);
  });

const lengthInCentimeters = (
  field: string,
  quantity: Quantity.Quantity<string>,
): Effect.Effect<Rational.Rational, InvalidPricingStateError> =>
  Effect.gen(function* () {
    if (quantity.dimension !== "Length") {
      return yield* invalid(field, "Expected Length quantity");
    }

    const base = Quantity.toBase(quantity);

    if (Rational.isNegative(base)) {
      return yield* invalid(field, "Length must be non-negative");
    }

    return Rational.divideUnsafe(base, Length.centimeter.factor);
  });

const positiveDivisor = (divisor: number): Effect.Effect<Rational.Rational, ShipmentError> =>
  Effect.gen(function* () {
    if (!Number.isFinite(divisor) || divisor <= 0) {
      return yield* invalid("divisor", "Volumetric divisor must be positive");
    }

    return toRational(divisor);
  });

const dimensionalWeightKilograms = (
  dimensions: ShipmentDimensions,
  divisor: number,
): Effect.Effect<Rational.Rational, ShipmentError> =>
  Effect.gen(function* () {
    const divisorValue = yield* positiveDivisor(divisor);
    const length = yield* lengthInCentimeters("dimensions.length", dimensions.length);
    const width = yield* lengthInCentimeters("dimensions.width", dimensions.width);
    const height = yield* lengthInCentimeters("dimensions.height", dimensions.height);
    const volume = Rational.multiply(Rational.multiply(length, width), height);

    return Rational.divideUnsafe(volume, divisorValue);
  });

export const dimensionalWeight = (
  dimensions: ShipmentDimensions,
  divisor = defaultVolumetricDivisor,
): Effect.Effect<Quantity.Quantity<"Mass">, ShipmentError> =>
  Effect.map(dimensionalWeightKilograms(dimensions, divisor), (kilograms) =>
    Mass.kilogram(kilograms),
  );

export const volumetricWeight = dimensionalWeight;

const subtractFreeWeight = (
  weight: Rational.Rational,
  freeWeight?: Quantity.Quantity<string>,
): Effect.Effect<Rational.Rational, ShipmentError> =>
  Effect.gen(function* () {
    if (freeWeight === undefined) {
      return weight;
    }

    const free = yield* massInKilograms("freeWeight", freeWeight);
    const remaining = Rational.subtract(weight, free);

    return Rational.isPositive(remaining) ? remaining : Rational.fromBigInt(0n);
  });

const weightFee = (
  baseFee: Money.Money<string>,
  perKilogram: Money.Money<string>,
  kilograms: Rational.Rational,
): Effect.Effect<Money.Money<string>, ShipmentError> =>
  Effect.gen(function* () {
    const rate = Rate.per(perKilogram, Mass.kilogram(1));
    const variable = yield* Rate.at(rate, Mass.kilogram(kilograms));
    const zero = yield* Money.zero(baseFee.currency, baseFee.scale);
    const base = yield* Money.add(zero, baseFee);

    return yield* Money.add(base, variable);
  });

export const weightCalculator =
  (config: WeightRate): ShippingCalculator =>
  (shipment) =>
    Effect.gen(function* () {
      const zero = yield* Money.zero(config.baseFee.currency, config.baseFee.scale);

      if (shipment.type !== "ship") {
        return zero;
      }

      const actual =
        shipment.weight === undefined
          ? Rational.fromBigInt(0n)
          : yield* massInKilograms("weight", shipment.weight);

      const chargeable = yield* subtractFreeWeight(actual, config.freeWeight);

      return yield* weightFee(config.baseFee, config.perKilogram, chargeable);
    });

export const weightRate = weightCalculator;

export const volumetricWeightCalculator =
  (config: VolumetricRate): ShippingCalculator =>
  (shipment) =>
    Effect.gen(function* () {
      const zero = yield* Money.zero(config.baseFee.currency, config.baseFee.scale);

      if (shipment.type !== "ship") {
        return zero;
      }

      const actual =
        shipment.weight === undefined
          ? Rational.fromBigInt(0n)
          : yield* massInKilograms("weight", shipment.weight);

      const dimensional =
        shipment.dimensions === undefined
          ? Rational.fromBigInt(0n)
          : yield* dimensionalWeightKilograms(
              shipment.dimensions,
              config.divisor ?? defaultVolumetricDivisor,
            );

      const billable = Rational.isGreaterThanOrEqualTo(dimensional, actual) ? dimensional : actual;
      const chargeable = yield* subtractFreeWeight(billable, config.freeWeight);

      return yield* weightFee(config.baseFee, config.perKilogram, chargeable);
    });

export const volumetricWeightRate = volumetricWeightCalculator;

const updateFees = (
  state: Model.PricingState,
  fees: ReadonlyArray<Model.FeeLine>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines: state.taxLines,
    fees,
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const sumMoney = (
  zero: Money.Money<string>,
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, ShipmentError> =>
  Effect.reduce(
    amounts,
    () => zero,
    (total, amount) => Money.add(total, amount),
  );

const feeId = (prefix: string, shipmentId: string): string => `${prefix}${shipmentId}`;

const applyShipments = (
  state: Model.PricingState,
  shipments: ReadonlyArray<Shipment>,
  calculator: ShippingCalculator,
  options?: FeeOptions,
): Effect.Effect<Model.PricingState, ShipmentError> =>
  Effect.gen(function* () {
    const prefix = options?.feePrefix ?? shippingFeePrefix;
    const defaultTaxable = options?.isTaxable ?? true;

    const additions = yield* Effect.forEach(
      shipments,
      (shipment) =>
        Effect.gen(function* () {
          if (shipment.type !== "ship") {
            return [];
          }

          const id = feeId(prefix, shipment.id);

          if (Array.some(state.fees, (fee) => fee.id === id)) {
            return [];
          }

          const calculated = yield* calculator(shipment);
          const zero = yield* Money.zero(state.currency);
          const amount = yield* Money.add(zero, calculated);

          if (!Money.isPositive(amount)) {
            return [];
          }

          return [
            Model.FeeLine.make({
              id,
              name: shipment.method ?? "Shipping",
              amount,
              isTaxable: shipment.isTaxable ?? defaultTaxable,
              isDiscountable: true,
            }),
          ];
        }),
      { concurrency: 1 },
    );

    const fees = Array.flatten(additions);

    return fees.length === 0 ? state : updateFees(state, [...state.fees, ...fees]);
  });

interface LineNet {
  readonly line: Model.LineItem;
  readonly net: Money.Money<string>;
}

const lineNets = (
  state: Model.PricingState,
): Effect.Effect<ReadonlyArray<LineNet>, ShipmentError> =>
  Effect.gen(function* () {
    if (state.lines.length === 0) {
      return [];
    }

    const grosses = yield* Effect.forEach(state.lines, Ledger.lineGross, { concurrency: 1 });
    const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

    const weights = Array.map(state.lines, (line, index) => {
      if (line.isDiscountable === false) {
        return 0n;
      }

      const gross = grosses[index];

      if (gross === undefined) {
        return 0n;
      }

      return Money.abs(gross).amount * state.currency.base ** BigInt(maxScale - gross.scale);
    });

    const zero = yield* Money.zero(state.currency);

    const orderAdjustments = Array.filter(
      state.adjustments,
      (adjustment) => adjustment.lineId === undefined,
    );

    const orderTotal = yield* sumMoney(
      zero,
      Array.map(orderAdjustments, (adjustment) => adjustment.amount),
    );

    const hasEligible = Array.some(weights, (weight) => weight > 0n);
    const strategy = yield* AllocationRemainderPolicy;
    const shares = hasEligible ? yield* AllocateApi.allocate(orderTotal, weights, strategy) : [];

    return yield* Effect.forEach(
      state.lines,
      (line, index) =>
        Effect.gen(function* () {
          const gross = grosses[index];

          if (gross === undefined) {
            return yield* invalid("lines", "Missing line gross");
          }

          const directAdjustments = Array.filter(
            state.adjustments,
            (adjustment) => adjustment.lineId === line.id,
          );

          const directTotal = yield* sumMoney(
            zero,
            Array.map(directAdjustments, (adjustment) => adjustment.amount),
          );

          const share = shares[index];

          if (share === undefined) {
            const zeroShare = yield* Money.zero(state.currency);
            const totalDiscount = yield* Money.add(directTotal, zeroShare);
            const afterDiscount = yield* Money.subtract(gross, totalDiscount);
            const zeroGross = yield* Money.zero(gross.currency, gross.scale);

            return {
              line,
              net: Money.isNegative(afterDiscount) ? zeroGross : afterDiscount,
            };
          }

          const totalDiscount = yield* Money.add(directTotal, share);
          const afterDiscount = yield* Money.subtract(gross, totalDiscount);
          const zeroGross = yield* Money.zero(gross.currency, gross.scale);

          return {
            line,
            net: Money.isNegative(afterDiscount) ? zeroGross : afterDiscount,
          };
        }),
      { concurrency: 1 },
    );
  });

export class ShipmentSummary extends Schema.Class<
  ShipmentSummary,
  { readonly brand: unique symbol }
>("ShipmentSummary")({
  shipment: Shipment,
  fee: Money.Schema,
  merchandise: Money.Schema,
  lineTaxBase: Money.Schema,
  feeTaxBase: Money.Schema,
  taxBase: Money.Schema,
}) {}

export class ShipmentPlan extends Schema.Class<ShipmentPlan, { readonly brand: unique symbol }>(
  "ShipmentPlan",
)({
  state: Model.PricingState,
  summaries: Schema.Array(ShipmentSummary),
}) {}

export const summarize = (
  state: Model.PricingState,
  shipments: ReadonlyArray<Shipment>,
  options?: FeeOptions,
): Effect.Effect<ReadonlyArray<ShipmentSummary>, ShipmentError> =>
  Effect.gen(function* () {
    const prefix = options?.feePrefix ?? shippingFeePrefix;
    const nets = yield* lineNets(state);
    const zero = yield* Money.zero(state.currency);

    return yield* Effect.forEach(
      shipments,
      (shipment) =>
        Effect.gen(function* () {
          const assigned = yield* Effect.forEach(
            shipment.lineIds,
            (lineId) =>
              Effect.gen(function* () {
                const matched = Array.findFirst(nets, (entry) => entry.line.id === lineId);

                if (Option.isNone(matched)) {
                  return yield* invalid("shipment.lineIds", `Unknown line: ${lineId}`);
                }

                return matched.value;
              }),
            { concurrency: 1 },
          );

          const merchandise = yield* sumMoney(
            zero,
            Array.map(assigned, (entry) => entry.net),
          );

          const taxableLines = Array.map(assigned, (entry) =>
            entry.line.isTaxExempt === true ? zero : entry.net,
          );

          const lineTaxBase = yield* sumMoney(zero, taxableLines);
          const id = feeId(prefix, shipment.id);
          const feeLine = Array.findFirst(state.fees, (fee) => fee.id === id);

          const fee = Option.match(feeLine, {
            onNone: () => Effect.succeed(zero),
            onSome: (line) => Money.add(zero, line.amount),
          });

          const feeAmount = yield* fee;

          const isFeeTaxable = Option.match(feeLine, {
            onNone: () => false,
            onSome: (line) => line.isTaxable && Money.isPositive(feeAmount),
          });

          const feeTaxBase = isFeeTaxable ? feeAmount : zero;
          const taxBase = yield* Money.add(lineTaxBase, feeTaxBase);

          return ShipmentSummary.make({
            shipment,
            fee: feeAmount,
            merchandise,
            lineTaxBase,
            feeTaxBase,
            taxBase,
          });
        }),
      { concurrency: 1 },
    );
  });

export const plan = (
  state: Model.PricingState,
  shipments: ReadonlyArray<Shipment>,
  calculator: ShippingCalculator,
  options?: FeeOptions,
): Effect.Effect<ShipmentPlan, ShipmentError> =>
  Effect.gen(function* () {
    const next = yield* applyShipments(state, shipments, calculator, options);
    const summaries = yield* summarize(next, shipments, options);

    return ShipmentPlan.make({ state: next, summaries });
  });

export const apply = (
  state: Model.PricingState,
  shipments: ReadonlyArray<Shipment>,
  calculator: ShippingCalculator,
  options?: FeeOptions,
): Effect.Effect<Model.PricingState, ShipmentError> =>
  Effect.map(plan(state, shipments, calculator, options), (result) => result.state);

export const rule =
  (
    shipments: ReadonlyArray<Shipment>,
    calculator: ShippingCalculator,
    options?: FeeOptions,
  ): Rule.PricingRule<never, ShipmentError, never> =>
  (state) =>
    apply(state, shipments, calculator, options);

const isShippingFee = (prefix: string, fee: Model.FeeLine): boolean =>
  Str.startsWith(prefix)(fee.id);

const removeShippingFees = (state: Model.PricingState, prefix: string): Model.PricingState => {
  const fees = Array.filter(state.fees, (fee) => !isShippingFee(prefix, fee));

  return fees.length === state.fees.length ? state : updateFees(state, fees);
};

const makeFeeWithAmount = (fee: Model.FeeLine, amount: Money.Money<string>): Model.FeeLine =>
  Model.FeeLine.make({
    id: fee.id,
    name: fee.name,
    amount,
    isTaxable: fee.isTaxable,
    isDiscountable: fee.isDiscountable,
  });

const resolveFreeShippingOptions = (
  options: FreeShippingOptions | ThresholdMode,
): FreeShippingOptions => (Predicate.isString(options) ? { mode: options } : options);

export const freeShipping = (
  threshold: Money.Money<string>,
  options: FreeShippingOptions | ThresholdMode = {},
): Rule.PricingRule<never, ShipmentError, never> => {
  const resolved = resolveFreeShippingOptions(options);
  const mode = resolved.mode ?? "post-discount";
  const prefix = resolved.feePrefix ?? shippingFeePrefix;
  const id = resolved.id ?? "free-shipping";
  const label = resolved.label ?? "free shipping";

  const check = (state: Model.PricingState) =>
    Effect.gen(function* () {
      const gross = yield* Ledger.gross(state);
      const discounts = yield* Ledger.discounts(state);
      const subtotal = mode === "pre-discount" ? gross : yield* Money.subtract(gross, discounts);
      const met = yield* Money.greaterThanOrEqual(subtotal, threshold);

      if (met) {
        return Trace.Eligible.make({});
      }

      const missingAmount = yield* Money.subtract(threshold, subtotal);

      return Trace.Ineligible.make({
        reason: "Minimum spend for free shipping not met",
        missingAmount,
      });
    });

  return Rule.whenEligible({ id, label }, check, (state) =>
    Effect.succeed(removeShippingFees(state, prefix)),
  );
};

const percentShippingDiscount =
  (percent: PercentInput, prefix: string): Rule.PricingRule<never, ShipmentError, never> =>
  (state) =>
    Effect.gen(function* () {
      const rate = toRate(percent);

      if (!Rational.isPositive(rate)) {
        return state;
      }

      const hasShipping = Array.some(state.fees, (fee) => isShippingFee(prefix, fee));

      if (!hasShipping) {
        return state;
      }

      const updated = yield* Effect.forEach(
        state.fees,
        (fee) =>
          Effect.gen(function* () {
            if (!isShippingFee(prefix, fee)) {
              return [fee];
            }

            const discount = yield* Money.multiply(fee.amount, rate);

            if (!Money.isPositive(discount)) {
              return [fee];
            }

            const nextAmount = yield* Money.subtract(fee.amount, discount);

            return Money.isPositive(nextAmount) ? [makeFeeWithAmount(fee, nextAmount)] : [];
          }),
        { concurrency: 1 },
      );

      return updateFees(state, Array.flatten(updated));
    });

export const shippingDiscount = (
  percent: PercentInput,
  label = "Shipping discount",
  id = "shipping-discount",
  feePrefix = shippingFeePrefix,
): Rule.PricingRule<never, ShipmentError, never> =>
  Rule.whenEligible(
    { id, label },
    () => Trace.Eligible.make({}),
    percentShippingDiscount(percent, feePrefix),
  );

export const shippingDiscountPercent = shippingDiscount;

const fixedShippingDiscount =
  (amount: Money.Money<string>, prefix: string): Rule.PricingRule<never, ShipmentError, never> =>
  (state) =>
    Effect.gen(function* () {
      const shipping = Array.filter(state.fees, (fee) => isShippingFee(prefix, fee));

      if (shipping.length === 0) {
        return state;
      }

      const zero = yield* Money.zero(state.currency);
      const requested = yield* Money.add(zero, amount);

      if (!Money.isPositive(requested)) {
        return state;
      }

      const total = yield* sumMoney(
        zero,
        Array.map(shipping, (fee) => fee.amount),
      );

      if (!Money.isPositive(total)) {
        return state;
      }

      const exceeds = yield* Money.greaterThan(requested, total);
      const discount = exceeds ? total : requested;

      const maxScale = Array.reduce(shipping, 0, (current, fee) =>
        Math.max(current, fee.amount.scale),
      );

      const weights = Array.map(
        shipping,
        (fee) =>
          Money.abs(fee.amount).amount * state.currency.base ** BigInt(maxScale - fee.amount.scale),
      );

      const strategy = yield* AllocationRemainderPolicy;
      const shares = yield* AllocateApi.allocate(discount, weights, strategy);

      const updated = yield* Effect.forEach(
        state.fees,
        (fee) =>
          Effect.gen(function* () {
            if (!isShippingFee(prefix, fee)) {
              return [fee];
            }

            const index = Array.findFirstIndex(shipping, (candidate) => candidate.id === fee.id);

            if (Option.isNone(index)) {
              return [fee];
            }

            const share = shares[index.value];

            if (share === undefined || Money.isZero(share)) {
              return [fee];
            }

            const nextAmount = yield* Money.subtract(fee.amount, share);

            return Money.isPositive(nextAmount) ? [makeFeeWithAmount(fee, nextAmount)] : [];
          }),
        { concurrency: 1 },
      );

      return updateFees(state, Array.flatten(updated));
    });

export const shippingDiscountFixed = (
  amount: Money.Money<string>,
  label = "Shipping discount",
  id = "shipping-discount-fixed",
  feePrefix = shippingFeePrefix,
): Rule.PricingRule<never, ShipmentError, never> =>
  Rule.whenEligible(
    { id, label },
    () => Trace.Eligible.make({}),
    fixedShippingDiscount(amount, feePrefix),
  );
