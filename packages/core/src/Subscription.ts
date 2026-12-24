// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact subscription arithmetic
import { CurrencyMismatchError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Duration from "@recipt/units/Duration";
import * as Quantity from "@recipt/units/Quantity";
import * as Rate from "@recipt/units/Rate";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

export class CreditNote extends Schema.Class<CreditNote, { readonly brand: unique symbol }>(
  "CreditNote",
)({
  id: Schema.String,
  amount: Money.Schema,
  reason: Schema.String,
}) {}

export class ProrationInput extends Schema.Class<ProrationInput, { readonly brand: unique symbol }>(
  "ProrationInput",
)({
  previousPrice: Money.Schema,
  nextPrice: Money.Schema,
  period: Quantity.Schema,
  used: Quantity.Schema,
}) {}

export class ProrationResult extends Schema.Class<
  ProrationResult,
  { readonly brand: unique symbol }
>("ProrationResult")({
  credit: Money.Schema,
  charge: Money.Schema,
  netAmount: Money.Schema,
  creditNote: Schema.optional(CreditNote),
}) {}

export interface ProrationOptions {
  readonly creditNoteId?: string;
  readonly reason?: string;
}

const validateAmount = (
  field: string,
  amount: Money.Money<string>,
): Effect.Effect<Money.Money<string>, InvalidPricingStateError> =>
  Money.isNegative(amount)
    ? Effect.fail(invalid(field, `${field} must be non-negative`))
    : Effect.succeed(amount);

const prorateImpl = (
  input: ProrationInput,
  options?: ProrationOptions,
): Effect.Effect<ProrationResult, PricingError> =>
  Effect.gen(function* () {
    if (input.period.dimension !== "Duration") {
      return yield* invalid("period", "Expected Duration quantity");
    }

    if (input.used.dimension !== "Duration") {
      return yield* invalid("used", "Expected Duration quantity");
    }

    const previousPrice = yield* validateAmount("previousPrice", input.previousPrice);
    const nextPrice = yield* validateAmount("nextPrice", input.nextPrice);
    const periodSeconds = Quantity.toBase(input.period);
    const usedSeconds = Quantity.toBase(input.used);

    if (!Rational.isPositive(periodSeconds)) {
      return yield* invalid("period", "Period must be positive");
    }

    if (Rational.isNegative(usedSeconds)) {
      return yield* invalid("used", "Used duration must be non-negative");
    }

    if (Rational.isGreaterThan(usedSeconds, periodSeconds)) {
      return yield* invalid("used", "Used duration cannot exceed the period");
    }

    const remainingSeconds = Rational.subtract(periodSeconds, usedSeconds);
    const period = Duration.seconds(periodSeconds);
    const previousRate = Rate.per(previousPrice, period);
    const nextRate = Rate.per(nextPrice, period);
    const credit = yield* Rate.at(previousRate, Duration.seconds(remainingSeconds));
    const charge = yield* Rate.at(nextRate, Duration.seconds(usedSeconds));
    const netAmount = yield* Money.subtract(charge, credit);

    const creditNote = Money.isPositive(credit)
      ? CreditNote.make({
          id: options?.creditNoteId ?? "subscription-proration-credit",
          amount: credit,
          reason: options?.reason ?? "Unused subscription period",
        })
      : undefined;

    return ProrationResult.make({
      credit,
      charge,
      netAmount,
      creditNote,
    });
  });

export const prorate = (
  input: ProrationInput,
  options?: ProrationOptions,
): Effect.Effect<ProrationResult, PricingError> => prorateImpl(input, options);

export const evaluateProration = prorate;

export const UsageTierModel = Schema.Literals(["graduated", "volume", "stairstep"]);

export type UsageTierModel = typeof UsageTierModel.Type;

export class UsageTier extends Schema.Class<UsageTier, { readonly brand: unique symbol }>(
  "UsageTier",
)({
  upTo: Schema.optionalKey(Quantity.Schema),
  unitPrice: Schema.optionalKey(Money.Schema),
  flatPrice: Schema.optionalKey(Money.Schema),
}) {}

interface NormalizedTier {
  readonly lower: Rational.Rational;
  readonly upper: Option.Option<Rational.Rational>;
  readonly price: Money.Money<string>;
}

const previousUpperOf = (
  tiers: ReadonlyArray<UsageTier>,
  index: number,
): Effect.Effect<Option.Option<Rational.Rational>, InvalidPricingStateError> => {
  if (index === 0) {
    return Effect.succeedNone;
  }

  const previous = tiers[index - 1];

  if (previous === undefined || previous.upTo === undefined) {
    return Effect.fail(invalid("upTo", "Tier bounds must be ordered"));
  }

  const previousUpper = Quantity.toBase(previous.upTo);

  return Effect.succeedSome(previousUpper);
};

const upperOf = (
  tier: UsageTier,
  index: number,
  count: number,
  usageDimension: string,
  usageBase: Rational.Rational,
): Effect.Effect<Option.Option<Rational.Rational>, InvalidPricingStateError> => {
  if (tier.upTo === undefined) {
    return index === count - 1
      ? Effect.succeedNone
      : Effect.fail(invalid("upTo", "Only the final tier may be open-ended"));
  }

  if (tier.upTo.dimension !== usageDimension) {
    return Effect.fail(invalid("upTo", "Tier bound dimension must match usage dimension"));
  }

  const upper = Quantity.toBase(tier.upTo);

  if (!Rational.isPositive(upper)) {
    return Effect.fail(invalid("upTo", "Tier bound must be positive"));
  }

  if (index === count - 1 && Rational.isGreaterThan(usageBase, upper)) {
    return Effect.fail(invalid("usage", "Usage exceeds the highest usage tier"));
  }

  return Effect.succeedSome(upper);
};

const tierPrice = (
  tier: UsageTier,
  model: UsageTierModel,
): Effect.Effect<Money.Money<string>, InvalidPricingStateError> => {
  const price = model === "stairstep" ? tier.flatPrice : tier.unitPrice;

  if (price === undefined) {
    return Effect.fail(
      invalid(
        "price",
        model === "stairstep"
          ? "Stairstep tiers require a flatPrice"
          : "Metered tiers require a unitPrice",
      ),
    );
  }

  if (Money.isNegative(price)) {
    return Effect.fail(invalid("price", "Tier price must be non-negative"));
  }

  return Effect.succeed(price);
};

const normalizeTier = (
  tier: UsageTier,
  index: number,
  tiers: ReadonlyArray<UsageTier>,
  model: UsageTierModel,
  usageDimension: string,
  usageBase: Rational.Rational,
): Effect.Effect<NormalizedTier, PricingError> =>
  Effect.gen(function* () {
    const upper = yield* upperOf(tier, index, tiers.length, usageDimension, usageBase);
    const previousUpper = yield* previousUpperOf(tiers, index);

    if (
      Option.isSome(upper) &&
      Option.isSome(previousUpper) &&
      !Rational.isGreaterThan(upper.value, previousUpper.value)
    ) {
      return yield* invalid("upTo", "Tier bounds must be strictly increasing");
    }

    const price = yield* tierPrice(tier, model);

    const lower = Option.match(previousUpper, {
      onNone: () => Rational.fromBigInt(0n),
      onSome: (value) => value,
    });

    return { lower, upper, price };
  });

const normalizeTiers = (
  usage: Quantity.Quantity<string>,
  tiers: ReadonlyArray<UsageTier>,
  model: UsageTierModel,
  usageBase: Rational.Rational,
): Effect.Effect<ReadonlyArray<NormalizedTier>, PricingError> =>
  Effect.gen(function* () {
    if (tiers.length === 0) {
      return yield* invalid("tiers", "At least one usage tier is required");
    }

    const normalized = yield* Effect.forEach(
      tiers,
      (tier, index) => normalizeTier(tier, index, tiers, model, usage.dimension, usageBase),
      { concurrency: 1 },
    );

    const first = normalized[0];

    if (first === undefined) {
      return yield* invalid("tiers", "At least one usage tier is required");
    }

    yield* Effect.forEach(
      normalized,
      (tier) =>
        Equal.equals(first.price.currency, tier.price.currency)
          ? Effect.void
          : Effect.fail(
              CurrencyMismatchError.make({
                expected: first.price.currency.code,
                actual: tier.price.currency.code,
              }),
            ),
      { concurrency: 1 },
    );

    return normalized;
  });

const evaluateGraduated = (
  normalized: ReadonlyArray<NormalizedTier>,
  usageBase: Rational.Rational,
  zero: Money.Money<string>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.reduce(
    normalized,
    () => zero,
    (total, tier) =>
      Effect.gen(function* () {
        const upper = Option.match(tier.upper, {
          onNone: () => usageBase,
          onSome: (bound) => (Rational.isGreaterThan(usageBase, bound) ? bound : usageBase),
        });

        if (!Rational.isGreaterThan(upper, tier.lower)) {
          return total;
        }

        const segment = Rational.subtract(upper, tier.lower);

        if (!Rational.isPositive(segment)) {
          return total;
        }

        const portion = yield* Money.multiply(tier.price, segment);

        return yield* Money.add(total, portion);
      }),
  );

export const evaluateUsageTiers = (
  usage: Quantity.Quantity<string>,
  tiers: ReadonlyArray<UsageTier>,
  model: UsageTierModel = "graduated",
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    const usageBase = Quantity.toBase(usage);

    if (Rational.isNegative(usageBase)) {
      return yield* invalid("usage", "Usage must be non-negative");
    }

    const normalized = yield* normalizeTiers(usage, tiers, model, usageBase);
    const first = normalized[0];

    if (first === undefined) {
      return yield* invalid("tiers", "At least one usage tier is required");
    }

    const zero = yield* Money.zero(first.price.currency, first.price.scale);

    if (Rational.isZero(usageBase)) {
      return zero;
    }

    if (model === "graduated") {
      return yield* evaluateGraduated(normalized, usageBase, zero);
    }

    const selected = Array.findFirst(
      normalized,
      (tier) => Option.isNone(tier.upper) || !Rational.isGreaterThan(usageBase, tier.upper.value),
    );

    if (Option.isNone(selected)) {
      return yield* invalid("usage", "Usage exceeds the highest usage tier");
    }

    if (model === "volume") {
      return yield* Money.multiply(selected.value.price, usageBase);
    }

    return selected.value.price;
  });
