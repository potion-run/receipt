// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact monetary arithmetic

import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Rational from "effect/Rational";
import type * as Currency from "./Currency.ts";
import { InvalidScaleError } from "./Error.ts";
import * as Money from "./Money.ts";
import * as Rounding from "./Rounding.ts";

export const convert: {
  <New extends string>(
    newCurrency: Currency.Currency<New>,
    rate: Rational.Rational,
    mode?: Rounding.RoundingMode,
  ): <C extends string>(self: Money.Money<C>) => Effect.Effect<Money.Money<New>, InvalidScaleError>;
  <C extends string, New extends string>(
    self: Money.Money<C>,
    newCurrency: Currency.Currency<New>,
    rate: Rational.Rational,
    mode?: Rounding.RoundingMode,
  ): Effect.Effect<Money.Money<New>, InvalidScaleError>;
} = dual(
  (args) => Money.isMoney(args[0]),
  <C extends string, New extends string>(
    self: Money.Money<C>,
    newCurrency: Currency.Currency<New>,
    rate: Rational.Rational,
    mode?: Rounding.RoundingMode,
  ): Effect.Effect<Money.Money<New>, InvalidScaleError> =>
    Effect.gen(function* () {
      if (!Number.isSafeInteger(newCurrency.exponent) || newCurrency.exponent < 0) {
        return yield* InvalidScaleError.make({
          scale: newCurrency.exponent,
        });
      }

      const roundingMode = mode ?? (yield* Effect.service(Rounding.RoundingPolicy));
      const sourceBase = self.currency.base ** BigInt(self.scale);
      const targetBase = newCurrency.base ** BigInt(newCurrency.exponent);

      const rational = Rational.makeUnsafe(
        self.amount * rate.numerator * targetBase,
        rate.denominator * sourceBase,
      );

      const rounded = Rational.toBigDecimal(rational, {
        scale: 0,
        mode: roundingMode,
      });

      return yield* Money.make(newCurrency, rounded.value, newCurrency.exponent);
    }),
);
