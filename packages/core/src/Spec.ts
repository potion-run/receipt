// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import type { Currency } from "@recipt/money/Currency";
import { InvalidAmountError } from "@recipt/money/Error";
import type { CurrencyMismatchError, InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Quantity from "@recipt/units/Quantity";
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Ledger from "./Ledger.ts";
import type * as Model from "./Model.ts";

export type PercentInput = Rational.Rational | bigint | number | string;

export const toRational = (input: PercentInput): Rational.Rational => {
  if (Rational.isRational(input)) {
    return input;
  }

  if (Predicate.isBigInt(input)) {
    return Rational.fromBigInt(input);
  }

  if (Predicate.isNumber(input)) {
    return Rational.fromBigDecimal(BigDecimal.fromStringUnsafe(String(input)));
  }

  const trimmed = Str.trim(input);

  return Str.includes(trimmed, "/")
    ? Rational.fromStringUnsafe(trimmed)
    : Rational.fromBigDecimal(BigDecimal.fromStringUnsafe(trimmed));
};

const percentFromDecimal = (value: string): Rational.Rational =>
  Rational.divideUnsafe(
    Rational.fromBigDecimal(BigDecimal.fromStringUnsafe(Str.trim(value))),
    Rational.fromBigInt(100n),
  );

export const toRate = (input: PercentInput): Rational.Rational => {
  if (Rational.isRational(input)) {
    return input;
  }

  if (Predicate.isBigInt(input)) {
    return percentFromDecimal(input.toString());
  }

  if (Predicate.isNumber(input)) {
    return percentFromDecimal(String(input));
  }

  const trimmed = Str.trim(input);

  if (Str.endsWith(trimmed, "%")) {
    return percentFromDecimal(Str.slice(trimmed, 0, -1));
  }

  if (Str.includes(trimmed, "/")) {
    return Rational.fromStringUnsafe(trimmed);
  }

  return percentFromDecimal(trimmed);
};

export const DecimalString = Schema.String.check(
  Schema.makeFilter((value) => Option.isSome(BigDecimal.fromString(value))),
);

export const PercentSchema = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

export const NonNegativeSchema = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

export const PositiveIntSchema = Schema.Int.check(Schema.isGreaterThan(0));

export const VolumeTier = Schema.Struct({
  minimumQuantity: NonNegativeSchema,
  percent: PercentSchema,
});

export type VolumeTier = typeof VolumeTier.Type;

export const parseAmount = (
  currency: Currency<string>,
  decimal: string,
): Effect.Effect<Money.Money<string>, InvalidScaleError | InvalidAmountError> =>
  Option.match(BigDecimal.fromString(decimal), {
    onNone: () => Effect.fail(InvalidAmountError.make({ amount: decimal })),
    onSome: (value) => Money.fromBigDecimal(currency, value),
  });

export const AlwaysConditionSpec = Schema.TaggedStruct("always", {});

export const SkuConditionSpec = Schema.TaggedStruct("sku", {
  sku: Schema.String,
});

export const TaxCategoryConditionSpec = Schema.TaggedStruct("tax-category", {
  taxCategory: Schema.String,
});

export const LineIdConditionSpec = Schema.TaggedStruct("line-id", {
  lineId: Schema.String,
});

export const MinQuantityConditionSpec = Schema.TaggedStruct("min-quantity", {
  minimumQuantity: NonNegativeSchema,
  sku: Schema.optionalKey(Schema.String),
});

export const MinSubtotalConditionSpec = Schema.TaggedStruct("min-subtotal", {
  minimumAmount: DecimalString,
});

export const ConditionSpec = Schema.Union([
  AlwaysConditionSpec,
  SkuConditionSpec,
  TaxCategoryConditionSpec,
  LineIdConditionSpec,
  MinQuantityConditionSpec,
  MinSubtotalConditionSpec,
]);

export type ConditionSpec = typeof ConditionSpec.Type;

export const DiscountPercentSpec = Schema.TaggedStruct("discount-percent", {
  id: Schema.String,
  label: Schema.String,
  percent: PercentSchema,
  lineId: Schema.optionalKey(Schema.String),
  allocate: Schema.optionalKey(Schema.Boolean),
  condition: Schema.optionalKey(ConditionSpec),
});

export const DiscountFixedSpec = Schema.TaggedStruct("discount-fixed", {
  id: Schema.String,
  label: Schema.String,
  amount: DecimalString,
  lineId: Schema.optionalKey(Schema.String),
  allocate: Schema.optionalKey(Schema.Boolean),
  condition: Schema.optionalKey(ConditionSpec),
});

export const DiscountFixedPriceSpec = Schema.TaggedStruct("discount-fixed-price", {
  id: Schema.String,
  label: Schema.String,
  price: DecimalString,
  lineId: Schema.String,
  condition: Schema.optionalKey(ConditionSpec),
});

export const DiscountBuyXGetYSpec = Schema.TaggedStruct("discount-buy-x-get-y", {
  id: Schema.String,
  label: Schema.String,
  buyQuantity: PositiveIntSchema,
  getQuantity: PositiveIntSchema,
  sku: Schema.optionalKey(Schema.String),
  condition: Schema.optionalKey(ConditionSpec),
});

export const DiscountTieredVolumeSpec = Schema.TaggedStruct("discount-tiered-volume", {
  id: Schema.String,
  label: Schema.String,
  tiers: Schema.Array(VolumeTier),
  condition: Schema.optionalKey(ConditionSpec),
});

export const DiscountSpec = Schema.Union([
  DiscountPercentSpec,
  DiscountFixedSpec,
  DiscountFixedPriceSpec,
  DiscountBuyXGetYSpec,
  DiscountTieredVolumeSpec,
]);

export type DiscountSpec = typeof DiscountSpec.Type;

export const FeeFixedSpec = Schema.TaggedStruct("fee-fixed", {
  id: Schema.String,
  name: Schema.String,
  amount: DecimalString,
  isTaxable: Schema.Boolean,
  isDiscountable: Schema.Boolean,
  condition: Schema.optionalKey(ConditionSpec),
});

export const FeePercentSpec = Schema.TaggedStruct("fee-percent", {
  id: Schema.String,
  name: Schema.String,
  percent: PercentSchema,
  isTaxable: Schema.Boolean,
  isDiscountable: Schema.Boolean,
  condition: Schema.optionalKey(ConditionSpec),
});

export const FeeSpec = Schema.Union([FeeFixedSpec, FeePercentSpec]);

export type FeeSpec = typeof FeeSpec.Type;

export const RuleSpec = Schema.Union([DiscountSpec, FeeSpec]);

export type RuleSpec = typeof RuleSpec.Type;

export const conditionMatches = (
  condition: ConditionSpec,
  state: Model.PricingState,
): Effect.Effect<boolean, CurrencyMismatchError | InvalidScaleError | InvalidAmountError> =>
  Match.value(condition).pipe(
    Match.tag("always", () => Effect.succeed(true)),
    Match.tag("sku", (value) =>
      Effect.succeed(Array.some(state.lines, (line) => line.sku === value.sku)),
    ),
    Match.tag("tax-category", (value) =>
      Effect.succeed(Array.some(state.lines, (line) => line.taxCategory === value.taxCategory)),
    ),
    Match.tag("line-id", (value) =>
      Effect.succeed(Array.some(state.lines, (line) => line.id === value.lineId)),
    ),
    Match.tag("min-quantity", (value) => {
      const lines =
        value.sku === undefined
          ? state.lines
          : Array.filter(state.lines, (line) => line.sku === value.sku);

      const total = Array.reduce(lines, Rational.fromBigInt(0n), (sum, line) =>
        Rational.sum(sum, Quantity.toBase(line.quantity)),
      );

      return Effect.succeed(
        Rational.isGreaterThanOrEqualTo(total, toRational(value.minimumQuantity)),
      );
    }),
    Match.tag("min-subtotal", (value) =>
      Effect.gen(function* () {
        const gross = yield* Ledger.gross(state);
        const discounts = yield* Ledger.discounts(state);
        const subtotal = yield* Money.subtract(gross, discounts);
        const minimum = yield* parseAmount(state.currency, value.minimumAmount);

        return yield* Money.greaterThanOrEqual(subtotal, minimum);
      }),
    ),
    Match.exhaustive,
  );
