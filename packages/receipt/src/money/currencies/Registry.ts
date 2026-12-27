import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaIssue from "effect/SchemaIssue";
import * as Str from "effect/String";
import * as Currency from "../Currency.ts";
import { UnknownCurrencyError } from "../Error.ts";
import * as Currencies from "./index.ts";

export type CurrencyCode = keyof typeof Currencies;

const normalizeCode = (code: string): string => Str.toUpperCase(Str.trim(code));

const entries: ReadonlyArray<readonly [string, Currency.Currency<string>]> = Array.map(
  Record.values(Currencies),
  (currency): readonly [string, Currency.Currency<string>] => [currency.code, currency],
);

const registry: Readonly<Record<string, Currency.Currency<string>>> = Object.freeze(
  Record.fromEntries(entries),
);

const CurrencyValueSchema = Schema.declare(Currency.isCurrency);

const currencyOrder = Order.mapInput(
  Order.String,
  (currency: Currency.Currency<string>) => currency.code,
);

export const byCode = (code: string): Option.Option<Currency.Currency<string>> =>
  Record.get(registry, normalizeCode(code));

export const isSupportedCode = (code: string): code is CurrencyCode =>
  Record.has(registry, normalizeCode(code));

export const fromCode = (
  code: string,
): Effect.Effect<Currency.Currency<string>, UnknownCurrencyError> =>
  Effect.fromOption(byCode(code), () => UnknownCurrencyError.make({ code }));

export const allCurrencies: ReadonlyArray<Currency.Currency<string>> = Array.sort(
  Record.values(Currencies),
  currencyOrder,
);

export const supportedCodes: ReadonlyArray<CurrencyCode> = Array.sort(
  Record.keys(Currencies),
  Order.String,
);

export const CurrencyFromCode: Schema.Codec<Currency.Currency<string>, string> = Schema.String.pipe(
  Schema.decodeTo(CurrencyValueSchema, {
    decode: SchemaGetter.transformEffect((code: string, options) =>
      Effect.fromOption(
        byCode(code),
        () =>
          new SchemaIssue.InvalidValue(
            { message: `Unknown currency code: ${code}` },
            code,
            options,
          ),
      ),
    ),
    encode: SchemaGetter.transform((currency: Currency.Currency<string>) => currency.code),
  }),
);
