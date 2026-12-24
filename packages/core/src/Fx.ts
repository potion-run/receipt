// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact FX rate arithmetic
import * as Convert from "@recipt/money/Convert";
import * as Currency from "@recipt/money/Currency";
import { CurrencyMismatchError, type InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import type { RoundingMode } from "@recipt/money/Rounding";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { InvalidPricingStateError } from "./Error.ts";

export type FxError = CurrencyMismatchError | InvalidScaleError | InvalidPricingStateError;

export const RationalSchema = Schema.Struct({
  numerator: Schema.BigInt,
  denominator: Schema.BigInt.check(Schema.isGreaterThanBigInt(0n)),
}).pipe(
  Schema.decodeTo(Schema.declare(Rational.isRational), {
    decode: SchemaGetter.transform((fields): Rational.Rational =>
      Rational.makeUnsafe(fields.numerator, fields.denominator),
    ),
    encode: SchemaGetter.transform((value: Rational.Rational) => ({
      numerator: value.numerator,
      denominator: value.denominator,
    })),
  }),
);

export const FxRefundPolicy = Schema.Literals(["original-rate", "spot-rate"]);

export type FxRefundPolicy = typeof FxRefundPolicy.Type;

export class FxSnapshot extends Schema.Class<FxSnapshot, { readonly brand: unique symbol }>(
  "FxSnapshot",
)({
  presentmentCurrency: Currency.Schema,
  settlementCurrency: Currency.Schema,
  rate: RationalSchema,
  refundPolicy: FxRefundPolicy,
}) {
  get refundFxPolicy(): FxRefundPolicy {
    return this.refundPolicy;
  }
}

export interface FxSnapshotInput {
  readonly presentmentCurrency: Currency.Currency<string>;
  readonly settlementCurrency: Currency.Currency<string>;
  readonly rate: Rational.Rational;
  readonly refundPolicy?: FxRefundPolicy;
}

export const snapshot = (input: FxSnapshotInput): FxSnapshot =>
  FxSnapshot.make({
    presentmentCurrency: input.presentmentCurrency,
    settlementCurrency: input.settlementCurrency,
    rate: input.rate,
    refundPolicy: input.refundPolicy ?? "original-rate",
  });

export const make = snapshot;

export const isFxSnapshot = (value: unknown): value is FxSnapshot =>
  Predicate.hasProperty(value, "presentmentCurrency") &&
  Predicate.hasProperty(value, "settlementCurrency") &&
  Predicate.hasProperty(value, "rate") &&
  Predicate.hasProperty(value, "refundPolicy");

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const requirePositiveRate = (
  rate: Rational.Rational,
): Effect.Effect<Rational.Rational, InvalidPricingStateError> =>
  Rational.isPositive(rate)
    ? Effect.succeed(rate)
    : Effect.fail(invalid("rate", "FX rate must be positive"));

const sameCurrency = (
  expected: Currency.Currency<string>,
  actual: Currency.Currency<string>,
): boolean =>
  expected.code === actual.code &&
  expected.base === actual.base &&
  expected.exponent === actual.exponent;

const requireCurrency = (
  expected: Currency.Currency<string>,
  actual: Currency.Currency<string>,
): Effect.Effect<void, CurrencyMismatchError> =>
  sameCurrency(expected, actual)
    ? Effect.void
    : Effect.fail(CurrencyMismatchError.make({ expected: expected.code, actual: actual.code }));

export const toSettlement: {
  (
    snapshot: FxSnapshot,
    amount: Money.Money<string>,
    mode?: RoundingMode,
  ): Effect.Effect<Money.Money<string>, FxError>;
  (
    snapshot: FxSnapshot,
    mode?: RoundingMode,
  ): (amount: Money.Money<string>) => Effect.Effect<Money.Money<string>, FxError>;
} = dual(
  (args) => isFxSnapshot(args[0]) && args.length >= 2,
  (
    fx: FxSnapshot,
    amount: Money.Money<string>,
    mode?: RoundingMode,
  ): Effect.Effect<Money.Money<string>, FxError> =>
    Effect.gen(function* () {
      yield* requireCurrency(fx.presentmentCurrency, amount.currency);
      const rate = yield* requirePositiveRate(fx.rate);

      return yield* Convert.convert(amount, fx.settlementCurrency, rate, mode);
    }),
);

export const convertPresentment = toSettlement;

export const toPresentment: {
  (
    snapshot: FxSnapshot,
    amount: Money.Money<string>,
    mode?: RoundingMode,
  ): Effect.Effect<Money.Money<string>, FxError>;
  (
    snapshot: FxSnapshot,
    mode?: RoundingMode,
  ): (amount: Money.Money<string>) => Effect.Effect<Money.Money<string>, FxError>;
} = dual(
  (args) => isFxSnapshot(args[0]) && args.length >= 2,
  (
    fx: FxSnapshot,
    amount: Money.Money<string>,
    mode?: RoundingMode,
  ): Effect.Effect<Money.Money<string>, FxError> =>
    Effect.gen(function* () {
      yield* requireCurrency(fx.settlementCurrency, amount.currency);
      const rate = yield* requirePositiveRate(fx.rate);
      const inverse = Rational.makeUnsafe(rate.denominator, rate.numerator);

      return yield* Convert.convert(amount, fx.presentmentCurrency, inverse, mode);
    }),
);

export const convertSettlement = toPresentment;

export const presentmentToSettlement = toSettlement;

export const settlementToPresentment = toPresentment;

export const convertToSettlement = toSettlement;

export const convertToPresentment = toPresentment;

const convertAuto = (
  fx: FxSnapshot,
  amount: Money.Money<string>,
  mode?: RoundingMode,
): Effect.Effect<Money.Money<string>, FxError> => {
  if (sameCurrency(amount.currency, fx.presentmentCurrency)) {
    return toSettlement(fx, amount, mode);
  }

  if (sameCurrency(amount.currency, fx.settlementCurrency)) {
    return toPresentment(fx, amount, mode);
  }

  return Effect.fail(
    CurrencyMismatchError.make({
      expected: fx.presentmentCurrency.code,
      actual: amount.currency.code,
    }),
  );
};

export function convert(
  snapshot: FxSnapshot,
  amount: Money.Money<string>,
  mode?: RoundingMode,
): Effect.Effect<Money.Money<string>, FxError>;
export function convert(
  amount: Money.Money<string>,
  snapshot: FxSnapshot,
  mode?: RoundingMode,
): Effect.Effect<Money.Money<string>, FxError>;
export function convert(
  first: FxSnapshot | Money.Money<string>,
  second: FxSnapshot | Money.Money<string>,
  mode?: RoundingMode,
): Effect.Effect<Money.Money<string>, FxError> {
  if (Money.isMoney(first)) {
    if (Money.isMoney(second)) {
      return Effect.die("Invalid FX convert arguments");
    }

    return convertAuto(second, first, mode);
  }

  if (Money.isMoney(second)) {
    return convertAuto(first, second, mode);
  }

  return Effect.die("Invalid FX convert arguments");
}

export const refundRate = (
  fx: FxSnapshot,
  spotRate?: Rational.Rational,
): Effect.Effect<Rational.Rational, InvalidPricingStateError> => {
  if (fx.refundPolicy === "original-rate") {
    return requirePositiveRate(fx.rate);
  }

  if (spotRate === undefined) {
    return Effect.fail(invalid("spotRate", "Spot rate is required for spot-rate refund FX policy"));
  }

  return requirePositiveRate(spotRate);
};

export const refundToSettlement = (
  fx: FxSnapshot,
  amount: Money.Money<string>,
  spotRate?: Rational.Rational,
  mode?: RoundingMode,
): Effect.Effect<Money.Money<string>, FxError> =>
  Effect.gen(function* () {
    yield* requireCurrency(fx.presentmentCurrency, amount.currency);
    const rate = yield* refundRate(fx, spotRate);

    return yield* Convert.convert(amount, fx.settlementCurrency, rate, mode);
  });

export const refundToPresentment = (
  fx: FxSnapshot,
  amount: Money.Money<string>,
  spotRate?: Rational.Rational,
  mode?: RoundingMode,
): Effect.Effect<Money.Money<string>, FxError> =>
  Effect.gen(function* () {
    yield* requireCurrency(fx.settlementCurrency, amount.currency);
    const rate = yield* refundRate(fx, spotRate);
    const inverse = Rational.makeUnsafe(rate.denominator, rate.numerator);

    return yield* Convert.convert(amount, fx.presentmentCurrency, inverse, mode);
  });

export const refund = refundToSettlement;
