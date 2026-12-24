import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Predicate from "effect/Predicate";
import * as SchemaApi from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

const TypeId = "~recipt/Currency";

export interface Currency<Code extends string = string> extends Equal.Equal {
  readonly [TypeId]: typeof TypeId;
  readonly code: Code;
  readonly base: bigint;
  readonly exponent: number;
}

interface CurrencyEncoded {
  readonly code: string;
  readonly base: bigint;
  readonly exponent: number;
}

export const isCurrency = (value: unknown): value is Currency<string> =>
  Predicate.hasProperty(value, TypeId);

export const make = <Code extends string>(
  code: Code,
  base: bigint,
  exponent: number,
): Currency<Code> => ({
  [TypeId]: TypeId,
  code,
  base,
  exponent,
  [Equal.symbol](that: Equal.Equal): boolean {
    return (
      Predicate.hasProperty(that, TypeId) &&
      Predicate.hasProperty(that, "code") &&
      Predicate.hasProperty(that, "base") &&
      Predicate.hasProperty(that, "exponent") &&
      code === that.code &&
      base === that.base &&
      exponent === that.exponent
    );
  },
  [Hash.symbol](): number {
    return Hash.combine(Hash.combine(Hash.string(code), Hash.hash(base)), Hash.number(exponent));
  },
});

const CurrencyCodeSchema = SchemaApi.String.check(SchemaApi.isPattern(/^[A-Z]{3}$/u));

const CurrencyBaseSchema = SchemaApi.BigInt.check(SchemaApi.isGreaterThanOrEqualToBigInt(2n));

const CurrencyExponentSchema = SchemaApi.Int.check(SchemaApi.isGreaterThanOrEqualTo(0));

const CurrencyEncodedSchema = SchemaApi.Struct({
  code: CurrencyCodeSchema,
  base: CurrencyBaseSchema,
  exponent: CurrencyExponentSchema,
});

const CurrencyValueSchema = SchemaApi.declare(isCurrency);

export const Schema = CurrencyEncodedSchema.pipe(
  SchemaApi.decodeTo(CurrencyValueSchema, {
    decode: SchemaGetter.transform((fields: CurrencyEncoded): Currency<string> =>
      make(fields.code, fields.base, fields.exponent),
    ),
    encode: SchemaGetter.transform((currency: Currency<string>): CurrencyEncoded => ({
      code: currency.code,
      base: currency.base,
      exponent: currency.exponent,
    })),
  }),
);
