import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { JPY } from "../../src/money/currencies/JPY.ts";
import { LKR } from "../../src/money/currencies/LKR.ts";
import * as Registry from "../../src/money/currencies/Registry.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Currency from "../../src/money/Currency.ts";

describe("Currency registry lookup", () => {
  it("looks up currencies by normalized code with exact base and exponent", () => {
    expect(Registry.byCode("lkr")).toEqual(Option.some(LKR));
    expect(Registry.byCode(" USD ")).toEqual(Option.some(USD));
    expect(Registry.byCode("JPY")).toEqual(Option.some(JPY));

    const lkr = Registry.byCode("lkr");
    expect(Option.isSome(lkr)).toBe(true);
    expect(Option.isSome(lkr) ? lkr.value.base : undefined).toBe(10n);
    expect(Option.isSome(lkr) ? lkr.value.exponent : undefined).toBe(2);
    expect(Registry.byCode("JPY").pipe(Option.map((currency) => currency.exponent))).toEqual(
      Option.some(0),
    );
  });

  it("returns none for unknown, empty, and whitespace-only codes", () => {
    expect(Option.isNone(Registry.byCode("ZZZ"))).toBe(true);
    expect(Option.isNone(Registry.byCode(""))).toBe(true);
    expect(Option.isNone(Registry.byCode("   "))).toBe(true);
    expect(Option.isNone(Registry.byCode("US"))).toBe(true);
  });

  it("narrows supported codes after normalization", () => {
    expect(Registry.isSupportedCode("lkr")).toBe(true);
    expect(Registry.isSupportedCode(" USD ")).toBe(true);
    expect(Registry.isSupportedCode("JPY")).toBe(true);
    expect(Registry.isSupportedCode("ZZZ")).toBe(false);
    expect(Registry.isSupportedCode("")).toBe(false);
  });

  it.effect("hydrates and fails through Effect with UnknownCurrencyError", () =>
    Effect.gen(function* () {
      const lkr = yield* Registry.fromCode(" lkr ");
      const usd = yield* Registry.fromCode("USD");
      expect(lkr).toBe(LKR);
      expect(usd).toBe(USD);

      const error = yield* Effect.flip(Registry.fromCode("ZZZ"));
      expect(Predicate.isTagged(error, "UnknownCurrencyError")).toBe(true);
      expect(error.code).toBe("ZZZ");
    }),
  );

  it("lists supported codes and currencies in sorted order", () => {
    const codes = Registry.supportedCodes;
    const currencies = Registry.allCurrencies;

    expect(codes.length).toBeGreaterThanOrEqual(150);
    expect(codes).toEqual(Array.map(currencies, (currency) => currency.code));
    expect(codes).toEqual(Array.sort(codes, Order.String));
    expect(new Set(codes).size).toBe(codes.length);
    expect(Array.every(currencies, (currency) => Currency.isCurrency(currency))).toBe(true);
    expect(Array.every(codes, (code) => Registry.isSupportedCode(code))).toBe(true);
  });

  it.effect("decodes and encodes CurrencyFromCode", () =>
    Effect.gen(function* () {
      const lkr = yield* Schema.decodeEffect(Registry.CurrencyFromCode)("lkr");
      const usd = yield* Schema.decodeEffect(Registry.CurrencyFromCode)(" USD ");
      const encodedLkr = yield* Schema.encodeEffect(Registry.CurrencyFromCode)(LKR);
      const jpy = yield* Schema.decodeEffect(Registry.CurrencyFromCode)("JPY");
      expect(lkr).toBe(LKR);
      expect(usd).toBe(USD);
      expect(encodedLkr).toBe("LKR");
      expect(jpy).toBe(JPY);
      expect(Option.isNone(Schema.decodeOption(Registry.CurrencyFromCode)("ZZZ"))).toBe(true);
    }),
  );

  it.effect(
    "round-trips every registry currency through CurrencyFromCode and Currency.Schema",
    () =>
      Effect.gen(function* () {
        for (const currency of Registry.allCurrencies) {
          const fromCode = Registry.byCode(currency.code);
          expect(Option.isSome(fromCode)).toBe(true);

          if (!Option.isSome(fromCode)) {
            continue;
          }

          expect(Equal.equals(fromCode.value, currency)).toBe(true);

          const encodedCode = yield* Schema.encodeEffect(Registry.CurrencyFromCode)(currency);
          expect(encodedCode).toBe(currency.code);
          const decodedCode = yield* Schema.decodeEffect(Registry.CurrencyFromCode)(encodedCode);

          expect(Equal.equals(decodedCode, currency)).toBe(true);

          const encodedCurrency = yield* Schema.encodeEffect(Currency.Schema)(currency);
          const decodedCurrency = yield* Schema.decodeEffect(Currency.Schema)(encodedCurrency);
          expect(Equal.equals(decodedCurrency, currency)).toBe(true);
        }
      }),
  );
});
