// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact loyalty point arithmetic
import { CurrencyMismatchError } from "@recipt/money/Error";
import type { InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import type { RoundingMode } from "@recipt/money/Rounding";
import * as Count from "@recipt/units/Count";
import * as Quantity from "@recipt/units/Quantity";
import * as Rate from "@recipt/units/Rate";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { dual } from "effect/Function";
import { InvalidPricingStateError } from "./Error.ts";

export const point = Count.each;

export const points = Count.each;

export type LoyaltyRate = Rate.Rate<Money.Money<string>, Quantity.QuantityValue<"Count">>;

export const LoyaltyRate = {
  make: (moneyPerPoint: Money.Money<string>): LoyaltyRate => Rate.per(moneyPerPoint, Count.each(1)),
  per: (moneyPerPoint: Money.Money<string>): LoyaltyRate => Rate.per(moneyPerPoint, Count.each(1)),
};

export type LoyaltyError = CurrencyMismatchError | InvalidScaleError | InvalidPricingStateError;

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const validateRate = (rate: LoyaltyRate): Effect.Effect<void, InvalidPricingStateError> =>
  rate.value.numerator > 0n
    ? Effect.void
    : Effect.fail(invalid("rate", "Loyalty rate must be positive"));

const ensureCurrency = (
  amount: Money.Money<string>,
  rate: LoyaltyRate,
): Effect.Effect<void, CurrencyMismatchError> => {
  const expectedCurrency = rate.numerator.currency;
  const actualCurrency = amount.currency;

  if (Equal.equals(expectedCurrency, actualCurrency)) {
    return Effect.void;
  }

  return Effect.fail(
    CurrencyMismatchError.make({
      expected: expectedCurrency.code,
      actual: actualCurrency.code,
    }),
  );
};

const pointsFor = (
  amount: Money.Money<string>,
  rate: LoyaltyRate,
  field: string,
): Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError> =>
  Effect.gen(function* () {
    yield* validateRate(rate);

    if (Money.isNegative(amount)) {
      return yield* invalid(field, "Amount must be non-negative");
    }

    yield* ensureCurrency(amount, rate);

    if (Money.isZero(amount)) {
      return Count.each(0);
    }

    const pointsPerMoney = Rate.invert(rate);
    const earned: Quantity.QuantityValue<"Count"> = Rate.at(pointsPerMoney, amount);

    return earned;
  });

const earnImpl = (
  spend: Money.Money<string>,
  rate: LoyaltyRate,
): Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError> => pointsFor(spend, rate, "spend");

export const earn: {
  (
    spend: Money.Money<string>,
    rate: LoyaltyRate,
  ): Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError>;
  (
    rate: LoyaltyRate,
  ): (spend: Money.Money<string>) => Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError>;
} = dual(2, earnImpl);

export const redeem = (
  pointsToRedeem: Quantity.Quantity<"Count">,
  rate: LoyaltyRate,
  mode?: RoundingMode,
): Effect.Effect<Money.Money<string>, LoyaltyError> =>
  Effect.gen(function* () {
    yield* validateRate(rate);

    if (Quantity.isNegative(pointsToRedeem)) {
      return yield* invalid("points", "Loyalty points must be non-negative");
    }

    if (Quantity.isZero(pointsToRedeem)) {
      return yield* Money.zero(rate.numerator.currency, rate.numerator.scale);
    }

    return yield* Rate.at(rate, pointsToRedeem, mode);
  });

const clawbackImpl = (
  refundAmount: Money.Money<string>,
  rate: LoyaltyRate,
): Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError> =>
  pointsFor(refundAmount, rate, "refund");

export const clawback: {
  (
    refundAmount: Money.Money<string>,
    rate: LoyaltyRate,
  ): Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError>;
  (
    rate: LoyaltyRate,
  ): (refundAmount: Money.Money<string>) => Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError>;
} = dual(2, clawbackImpl);

export const refundClawback = clawback;

export const applyClawback = (
  balance: Quantity.Quantity<"Count">,
  refundAmount: Money.Money<string>,
  rate: LoyaltyRate,
): Effect.Effect<Quantity.Quantity<"Count">, LoyaltyError> =>
  Effect.gen(function* () {
    if (Quantity.isNegative(balance)) {
      return yield* invalid("balance", "Loyalty balance must be non-negative");
    }

    const clawed = yield* clawbackImpl(refundAmount, rate);
    const remaining = Quantity.subtract(balance, clawed);

    return Quantity.isNegative(remaining) ? Count.each(0) : remaining;
  });
