// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact rate arithmetic
import type { InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Rounding from "@recipt/money/Rounding";
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { dual, pipe } from "effect/Function";
import * as Hash from "effect/Hash";
import { NodeInspectSymbol, type Inspectable } from "effect/Inspectable";
import * as Pipeable from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Str from "effect/String";
import * as Quantity from "./Quantity.ts";

const TypeId = "~recipt/Rate";

export type Measure = Money.Money<string> | Quantity.QuantityValue<string> | Rational.Rational;

export interface Rate<Num extends Measure = Measure, Den extends Measure = Measure>
  extends Equal.Equal, Pipeable.Pipeable, Inspectable {
  readonly [TypeId]: typeof TypeId;
  readonly numerator: Num;
  readonly denominator: Den;
  readonly value: Rational.Rational;
}

export const isRate = (value: unknown): value is Rate => Predicate.hasProperty(value, TypeId);

const hasRateProperties = (value: Equal.Equal): value is Rate =>
  Predicate.hasProperty(value, TypeId) &&
  Predicate.hasProperty(value, "numerator") &&
  Predicate.hasProperty(value, "denominator") &&
  Predicate.hasProperty(value, "value");

const inputToRational = (input: Quantity.Input): Rational.Rational => {
  if (Rational.isRational(input)) {
    return input;
  }

  if (Predicate.isBigInt(input)) {
    return Rational.fromBigInt(input);
  }

  if (Predicate.isNumber(input)) {
    return Rational.fromBigDecimal(BigDecimal.fromNumberUnsafe(input));
  }

  return Str.includes(input, "/")
    ? Rational.fromStringUnsafe(input)
    : Rational.fromBigDecimal(BigDecimal.fromStringUnsafe(input));
};

const toMeasure = (input: Measure | Quantity.Input): Measure => {
  if (Money.isMoney(input)) {
    return input;
  }

  if (Quantity.isQuantity(input)) {
    return input;
  }

  return inputToRational(input);
};

const measureOf = (value: Measure): Rational.Rational => {
  if (Money.isMoney(value)) {
    return Rational.makeUnsafe(value.amount, value.currency.base ** BigInt(value.scale));
  }

  if (Quantity.isQuantity(value)) {
    return Quantity.toBase(value);
  }

  return value;
};

const measureKey = (value: Measure): string => {
  if (Money.isMoney(value)) {
    return `money:${value.currency.code}:${value.currency.base.toString()}:${value.currency.exponent}`;
  }

  if (Quantity.isQuantity(value)) {
    return `quantity:${value.dimension}`;
  }

  return "scalar";
};

const ensureCompatible = (expected: Measure, actual: Measure): void => {
  if (Money.isMoney(expected)) {
    if (!Money.isMoney(actual) || !Equal.equals(expected.currency, actual.currency)) {
      throw new RangeError("Incompatible rate currencies");
    }

    return;
  }

  if (Quantity.isQuantity(expected)) {
    if (!Quantity.isQuantity(actual) || expected.dimension !== actual.dimension) {
      throw new RangeError("Incompatible rate dimensions");
    }

    return;
  }

  if (!Rational.isRational(actual)) {
    throw new RangeError("Incompatible rate measures");
  }
};

const serializeRate = <Num extends Measure, Den extends Measure>(rate: Rate<Num, Den>) => ({
  _id: "recipt/Rate",
  numerator: measureKey(rate.numerator),
  denominator: measureKey(rate.denominator),
  value: {
    numerator: rate.value.numerator.toString(),
    denominator: rate.value.denominator.toString(),
  },
});

const createRate = <Num extends Measure, Den extends Measure>(
  numerator: Num,
  denominator: Den,
  value: Rational.Rational,
): Rate<Num, Den> => {
  const self: Rate<Num, Den> = {
    [TypeId]: TypeId,
    numerator,
    denominator,
    value,
    [Equal.symbol](that: Equal.Equal): boolean {
      return (
        hasRateProperties(that) &&
        measureKey(self.numerator) === measureKey(that.numerator) &&
        measureKey(self.denominator) === measureKey(that.denominator) &&
        Rational.equals(self.value, that.value)
      );
    },
    [Hash.symbol](): number {
      const numeratorKey = measureKey(self.numerator);
      const denominatorKey = measureKey(self.denominator);
      const numeratorHash = Hash.string(numeratorKey);
      const denominatorHash = Hash.string(denominatorKey);
      const valueHash = Hash.hash(self.value);

      return pipe(numeratorHash, Hash.combine(denominatorHash), Hash.combine(valueHash));
    },
    toString(): string {
      return `Rate(${Rational.format(self.value)} ${measureKey(self.numerator)}/${measureKey(self.denominator)})`;
    },
    toJSON() {
      return serializeRate(self);
    },
    [NodeInspectSymbol]() {
      return serializeRate(self);
    },
    pipe() {
      return Pipeable.pipeArguments(this, arguments);
    },
  };

  return self;
};

export function per<C extends string, U extends Quantity.QuantityValue<string>>(
  numerator: Money.Money<C>,
  denominator: U,
): Rate<Money.Money<C>, U>;
export function per<C extends string, D extends string>(
  numerator: Money.Money<C>,
  denominator: Money.Money<D>,
): Rate<Money.Money<C>, Money.Money<D>>;
export function per<D extends string, C extends string>(
  numerator: Quantity.QuantityValue<D>,
  denominator: Money.Money<C>,
): Rate<Quantity.QuantityValue<D>, Money.Money<C>>;
export function per<D extends string, D2 extends string>(
  numerator: Quantity.QuantityValue<D>,
  denominator: Quantity.QuantityValue<D2>,
): Rate<Quantity.QuantityValue<D>, Quantity.QuantityValue<D2>>;
export function per(
  numerator: Quantity.Input,
  denominator: Quantity.Input,
): Rate<Rational.Rational, Rational.Rational>;
export function per(
  numerator: Measure | Quantity.Input,
  denominator: Measure | Quantity.Input,
): Rate<Measure, Measure> {
  const numMeasure = toMeasure(numerator);
  const denMeasure = toMeasure(denominator);
  const numeratorValue = measureOf(numMeasure);
  const denominatorValue = measureOf(denMeasure);

  if (Rational.isZero(denominatorValue)) {
    throw new RangeError("Rate denominator must be non-zero");
  }

  return createRate(
    numMeasure,
    denMeasure,
    Rational.divideUnsafe(numeratorValue, denominatorValue),
  );
}

const applyMoney = <C extends string>(
  numerator: Money.Money<C>,
  value: Rational.Rational,
  denominatorValue: Rational.Rational,
  mode?: Rounding.RoundingMode,
): Effect.Effect<Money.Money<C>, InvalidScaleError> =>
  Effect.gen(function* () {
    const roundingMode = mode ?? (yield* Effect.service(Rounding.RoundingPolicy));
    const exactValue = Rational.multiply(value, denominatorValue);
    const scaleFactor = Rational.fromBigInt(numerator.currency.base ** BigInt(numerator.scale));
    const minorUnits = Rational.multiply(exactValue, scaleFactor);

    const rounded = Rational.toBigDecimal(minorUnits, { scale: 0, mode: roundingMode });

    return yield* Money.make(numerator.currency, rounded.value, numerator.scale);
  });

export function at<C extends string, U extends Quantity.QuantityValue<string>>(
  rate: Rate<Money.Money<C>, U>,
  denominator: U,
  mode?: Rounding.RoundingMode,
): Effect.Effect<Money.Money<C>, InvalidScaleError>;
export function at<C extends string, D extends string>(
  rate: Rate<Money.Money<C>, Money.Money<D>>,
  denominator: Money.Money<D>,
  mode?: Rounding.RoundingMode,
): Effect.Effect<Money.Money<C>, InvalidScaleError>;
export function at<
  N extends Quantity.QuantityValue<string>,
  D extends Quantity.QuantityValue<string>,
>(rate: Rate<N, D>, denominator: D): N;
export function at<N extends Quantity.QuantityValue<string>, C extends string>(
  rate: Rate<N, Money.Money<C>>,
  denominator: Money.Money<C>,
): N;
export function at(
  rate: Rate<Rational.Rational, Rational.Rational>,
  denominator: Quantity.Input,
): Rational.Rational;
export function at(
  rate: Rate<Measure, Measure>,
  denominator: Measure | Quantity.Input,
  mode?: Rounding.RoundingMode,
):
  | Effect.Effect<Money.Money<string>, InvalidScaleError>
  | Quantity.QuantityValue<string>
  | Rational.Rational {
  const actual = toMeasure(denominator);

  ensureCompatible(rate.denominator, actual);
  const denominatorValue = measureOf(actual);

  if (Money.isMoney(rate.numerator)) {
    return applyMoney(rate.numerator, rate.value, denominatorValue, mode);
  }

  if (Quantity.isQuantity(rate.numerator)) {
    const baseValue = Rational.multiply(rate.value, denominatorValue);

    return Quantity.make(
      rate.numerator.unit,
      Rational.divideUnsafe(baseValue, rate.numerator.unit.factor),
    );
  }

  return Rational.multiply(rate.value, denominatorValue);
}

export const invert = <Num extends Measure, Den extends Measure>(
  rate: Rate<Num, Den>,
): Rate<Den, Num> => {
  if (Rational.isZero(rate.value)) {
    throw new RangeError("Cannot invert a zero rate");
  }

  return createRate(
    rate.denominator,
    rate.numerator,
    Rational.makeUnsafe(rate.value.denominator, rate.value.numerator),
  );
};

export const compose: {
  <Middle extends Measure, Den extends Measure>(
    second: Rate<Middle, Den>,
  ): <Num extends Measure>(first: Rate<Num, Middle>) => Rate<Num, Den>;
  <Num extends Measure, Middle extends Measure, Den extends Measure>(
    first: Rate<Num, Middle>,
    second: Rate<Middle, Den>,
  ): Rate<Num, Den>;
} = dual(
  2,
  <Num extends Measure, Middle extends Measure, Den extends Measure>(
    first: Rate<Num, Middle>,
    second: Rate<Middle, Den>,
  ): Rate<Num, Den> => {
    ensureCompatible(first.denominator, second.numerator);

    return createRate(
      first.numerator,
      second.denominator,
      Rational.multiply(first.value, second.value),
    );
  },
);
