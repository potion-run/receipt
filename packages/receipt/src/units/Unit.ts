// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit conversions
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as SchemaApi from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

const TypeId = "~recipt/Unit";

export type FactorInput = Rational.Rational | bigint;

export interface Unit<Dimension extends string = string> extends Equal.Equal {
  readonly [TypeId]: typeof TypeId;
  readonly dimension: Dimension;
  readonly symbol: string;
  readonly factor: Rational.Rational;
  toString(): string;
}

export type DimensionOf<U> =
  U extends Unit<infer Dimension> ? Dimension : U extends string ? U : never;

export const isUnit = (value: unknown): value is Unit<string> =>
  Predicate.hasProperty(value, TypeId);

const hasUnitProperties = (value: Equal.Equal): value is Unit<string> =>
  Predicate.hasProperty(value, TypeId) &&
  Predicate.hasProperty(value, "dimension") &&
  Predicate.hasProperty(value, "symbol") &&
  Predicate.hasProperty(value, "factor");

const toFactor = (factor: FactorInput): Rational.Rational =>
  Rational.isRational(factor) ? factor : Rational.fromBigInt(factor);

export const make = <Dimension extends string>(
  dimension: Dimension,
  symbol: string,
  factor: FactorInput = 1n,
): Unit<Dimension> => {
  const rational = toFactor(factor);

  if (!Rational.isPositive(rational)) {
    throw new RangeError(`Unit factor must be positive: ${Rational.format(rational)}`);
  }

  return {
    [TypeId]: TypeId,
    dimension,
    symbol,
    factor: rational,
    [Equal.symbol](that: Equal.Equal): boolean {
      return (
        hasUnitProperties(that) &&
        dimension === that.dimension &&
        symbol === that.symbol &&
        Rational.equals(rational, that.factor)
      );
    },
    [Hash.symbol](): number {
      return Hash.combine(
        Hash.combine(Hash.string(dimension), Hash.string(symbol)),
        Hash.hash(rational),
      );
    },
    toString(): string {
      return `Unit(${dimension} ${symbol})`;
    },
  };
};

export const custom = <Dimension extends string>(
  dimension: Dimension,
  symbolOrFactor?: string | FactorInput,
  factor?: FactorInput,
): Unit<Dimension> => {
  if (symbolOrFactor === undefined) {
    return make(dimension, dimension, 1n);
  }

  if (Predicate.isString(symbolOrFactor)) {
    return make(dimension, symbolOrFactor, factor ?? 1n);
  }

  return make(dimension, dimension, symbolOrFactor);
};

const UnitEncodedSchema = SchemaApi.Struct({
  dimension: SchemaApi.String,
  symbol: SchemaApi.String,
  factor: SchemaApi.Struct({
    numerator: SchemaApi.BigInt.check(SchemaApi.isGreaterThanBigInt(0n)),
    denominator: SchemaApi.BigInt.check(SchemaApi.isGreaterThanOrEqualToBigInt(1n)),
  }),
});

const UnitValueSchema = SchemaApi.declare(isUnit);

export const Schema = UnitEncodedSchema.pipe(
  SchemaApi.decodeTo(UnitValueSchema, {
    decode: SchemaGetter.transform((fields): Unit<string> =>
      make(
        fields.dimension,
        fields.symbol,
        Rational.makeUnsafe(fields.factor.numerator, fields.factor.denominator),
      ),
    ),
    encode: SchemaGetter.transform((unit: Unit<string>) => ({
      dimension: unit.dimension,
      symbol: unit.symbol,
      factor: {
        numerator: unit.factor.numerator,
        denominator: unit.factor.denominator,
      },
    })),
  }),
);
