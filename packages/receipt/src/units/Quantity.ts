// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit arithmetic
import * as BigDecimal from "effect/BigDecimal";
import * as Equal from "effect/Equal";
import { dual } from "effect/Function";
import * as Hash from "effect/Hash";
import { NodeInspectSymbol, type Inspectable } from "effect/Inspectable";
import * as OrderApi from "effect/Order";
import type { Ordering } from "effect/Ordering";
import * as Pipeable from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as SchemaApi from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Str from "effect/String";
import * as Unit from "./Unit.ts";

const TypeId = "~recipt/Quantity";

export type Input = bigint | number | string | Rational.Rational;

export interface QuantityValue<Dimension extends string = string>
  extends Equal.Equal, Pipeable.Pipeable, Inspectable {
  readonly [TypeId]: typeof TypeId;
  readonly dimension: Dimension;
  readonly unit: Unit.Unit<Dimension>;
  readonly value: Rational.Rational;
}

export type Quantity<U extends Unit.Unit<string> | string = string> = QuantityValue<
  Unit.DimensionOf<U>
>;

export interface UnitConstructor<Dimension extends string> extends Unit.Unit<Dimension> {
  (value: Input): QuantityValue<Dimension>;
}

export const isQuantity = (value: unknown): value is QuantityValue<string> =>
  Predicate.hasProperty(value, TypeId);

const hasQuantityProperties = (value: Equal.Equal): value is QuantityValue<string> =>
  Predicate.hasProperty(value, TypeId) &&
  Predicate.hasProperty(value, "dimension") &&
  Predicate.hasProperty(value, "unit") &&
  Predicate.hasProperty(value, "value");

const inputToRational = (input: Input): Rational.Rational => {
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

const baseValue = <Dimension extends string>(
  quantity: QuantityValue<Dimension>,
): Rational.Rational => Rational.multiply(quantity.value, quantity.unit.factor);

const ensureSameDimension = (left: string, right: string): void => {
  if (left !== right) {
    throw new RangeError(`Incompatible quantity dimensions: ${left} and ${right}`);
  }
};

const serializeFactor = (factor: Rational.Rational) => ({
  numerator: factor.numerator.toString(),
  denominator: factor.denominator.toString(),
});

const serializeQuantity = (quantity: QuantityValue<string>) => ({
  _id: "recipt/Quantity",
  dimension: quantity.dimension,
  unit: {
    dimension: quantity.unit.dimension,
    symbol: quantity.unit.symbol,
    factor: serializeFactor(quantity.unit.factor),
  },
  value: serializeFactor(quantity.value),
});

const createQuantity = <Dimension extends string>(
  unit: Unit.Unit<Dimension>,
  value: Rational.Rational,
): QuantityValue<Dimension> => {
  const self: QuantityValue<Dimension> = {
    [TypeId]: TypeId,
    dimension: unit.dimension,
    unit,
    value,
    [Equal.symbol](that: Equal.Equal): boolean {
      return (
        hasQuantityProperties(that) &&
        self.dimension === that.dimension &&
        Rational.equals(baseValue(self), baseValue(that))
      );
    },
    [Hash.symbol](): number {
      const base = baseValue(self);

      return Hash.combine(Hash.string(self.dimension), Hash.hash(base));
    },
    toString(): string {
      return `Quantity(${self.dimension} ${Rational.format(self.value)} ${self.unit.symbol})`;
    },
    toJSON() {
      return serializeQuantity(self);
    },
    [NodeInspectSymbol]() {
      return serializeQuantity(self);
    },
    pipe() {
      return Pipeable.pipeArguments(this, arguments);
    },
  };

  return self;
};

export const make = <Dimension extends string>(
  unit: Unit.Unit<Dimension>,
  value: Input,
): QuantityValue<Dimension> => createQuantity(unit, inputToRational(value));

export const defineUnit = <Dimension extends string>(
  dimension: Dimension,
  symbol: string,
  factor: Unit.FactorInput,
): UnitConstructor<Dimension> => {
  const descriptor = Unit.make(dimension, symbol, factor);

  return Object.assign(
    (value: Input): QuantityValue<Dimension> => make(descriptor, value),
    descriptor,
  );
};

export const zero = <Dimension extends string>(
  unit: Unit.Unit<Dimension>,
): QuantityValue<Dimension> => make(unit, 0n);

export const toBase = <Dimension extends string>(
  quantity: QuantityValue<Dimension>,
): Rational.Rational => baseValue(quantity);

export const convert: {
  <Dimension extends string>(
    unit: Unit.Unit<Dimension>,
  ): (self: QuantityValue<Dimension>) => QuantityValue<Dimension>;
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    unit: NoInfer<Unit.Unit<Dimension>>,
  ): QuantityValue<Dimension>;
} = dual(
  2,
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    unit: Unit.Unit<Dimension>,
  ): QuantityValue<Dimension> => {
    ensureSameDimension(self.dimension, unit.dimension);

    if (Equal.equals(self.unit, unit)) {
      return self;
    }

    return createQuantity(unit, Rational.divideUnsafe(baseValue(self), unit.factor));
  },
);

export const valueIn: {
  <Dimension extends string>(
    unit: Unit.Unit<Dimension>,
  ): (self: QuantityValue<Dimension>) => Rational.Rational;
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    unit: NoInfer<Unit.Unit<Dimension>>,
  ): Rational.Rational;
} = dual(
  2,
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    unit: Unit.Unit<Dimension>,
  ): Rational.Rational => {
    ensureSameDimension(self.dimension, unit.dimension);

    return Rational.divideUnsafe(baseValue(self), unit.factor);
  },
);

export const add: {
  <Dimension extends string>(
    that: QuantityValue<Dimension>,
  ): (self: QuantityValue<Dimension>) => QuantityValue<Dimension>;
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    that: NoInfer<QuantityValue<Dimension>>,
  ): QuantityValue<Dimension>;
} = dual(
  2,
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    that: QuantityValue<Dimension>,
  ): QuantityValue<Dimension> => {
    ensureSameDimension(self.dimension, that.dimension);
    const total = Rational.sum(baseValue(self), baseValue(that));

    return createQuantity(self.unit, Rational.divideUnsafe(total, self.unit.factor));
  },
);

export const subtract: {
  <Dimension extends string>(
    that: QuantityValue<Dimension>,
  ): (self: QuantityValue<Dimension>) => QuantityValue<Dimension>;
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    that: NoInfer<QuantityValue<Dimension>>,
  ): QuantityValue<Dimension>;
} = dual(
  2,
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    that: QuantityValue<Dimension>,
  ): QuantityValue<Dimension> => {
    ensureSameDimension(self.dimension, that.dimension);
    const difference = Rational.subtract(baseValue(self), baseValue(that));

    return createQuantity(self.unit, Rational.divideUnsafe(difference, self.unit.factor));
  },
);

export const scale: {
  (
    factor: Input,
  ): <Dimension extends string>(self: QuantityValue<Dimension>) => QuantityValue<Dimension>;
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    factor: Input,
  ): QuantityValue<Dimension>;
} = dual(
  2,
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    factor: Input,
  ): QuantityValue<Dimension> =>
    createQuantity(self.unit, Rational.multiply(self.value, inputToRational(factor))),
);

export const ratio: {
  <Dimension extends string>(
    that: QuantityValue<Dimension>,
  ): (self: QuantityValue<Dimension>) => Rational.Rational;
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    that: NoInfer<QuantityValue<Dimension>>,
  ): Rational.Rational;
} = dual(
  2,
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    that: QuantityValue<Dimension>,
  ): Rational.Rational => {
    ensureSameDimension(self.dimension, that.dimension);

    return Rational.divideUnsafe(baseValue(self), baseValue(that));
  },
);

export const negate = <Dimension extends string>(
  quantity: QuantityValue<Dimension>,
): QuantityValue<Dimension> => createQuantity(quantity.unit, Rational.negate(quantity.value));

export const abs = <Dimension extends string>(
  quantity: QuantityValue<Dimension>,
): QuantityValue<Dimension> => createQuantity(quantity.unit, Rational.abs(quantity.value));

export const isZero = <Dimension extends string>(quantity: QuantityValue<Dimension>): boolean =>
  Rational.isZero(quantity.value);

export const isPositive = <Dimension extends string>(quantity: QuantityValue<Dimension>): boolean =>
  Rational.isPositive(quantity.value);

export const isNegative = <Dimension extends string>(quantity: QuantityValue<Dimension>): boolean =>
  Rational.isNegative(quantity.value);

const compareQuantities = (self: QuantityValue<string>, that: QuantityValue<string>): Ordering => {
  if (self.dimension !== that.dimension) {
    return self.dimension < that.dimension ? -1 : 1;
  }

  return Rational.Order(baseValue(self), baseValue(that));
};

export const compare: {
  <Dimension extends string>(
    that: QuantityValue<Dimension>,
  ): (self: QuantityValue<Dimension>) => Ordering;
  <Dimension extends string>(
    self: QuantityValue<Dimension>,
    that: NoInfer<QuantityValue<Dimension>>,
  ): Ordering;
} = dual(2, compareQuantities);

export const Order: OrderApi.Order<QuantityValue<string>> = OrderApi.make(compareQuantities);

const QuantityEncodedSchema = SchemaApi.Struct({
  unit: Unit.Schema,
  value: SchemaApi.Struct({
    numerator: SchemaApi.BigInt,
    denominator: SchemaApi.BigInt.check(SchemaApi.isGreaterThanOrEqualToBigInt(1n)),
  }),
});

const QuantityValueSchema = SchemaApi.declare(isQuantity);

export const Schema = QuantityEncodedSchema.pipe(
  SchemaApi.decodeTo(QuantityValueSchema, {
    decode: SchemaGetter.transform((fields): QuantityValue<string> =>
      createQuantity(
        fields.unit,
        Rational.makeUnsafe(fields.value.numerator, fields.value.denominator),
      ),
    ),
    encode: SchemaGetter.transform((quantity: QuantityValue<string>) => ({
      unit: quantity.unit,
      value: {
        numerator: quantity.value.numerator,
        denominator: quantity.value.denominator,
      },
    })),
  }),
);
