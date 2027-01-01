import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { BHD } from "../../src/money/currencies/BHD.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { GBP } from "../../src/money/currencies/GBP.ts";
import * as Currencies from "../../src/money/currencies/index.ts";
import { INR } from "../../src/money/currencies/INR.ts";
import { JPY } from "../../src/money/currencies/JPY.ts";
import { KRW } from "../../src/money/currencies/KRW.ts";
import { KWD } from "../../src/money/currencies/KWD.ts";
import { MGA } from "../../src/money/currencies/MGA.ts";
import { MRU } from "../../src/money/currencies/MRU.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Currency from "../../src/money/Currency.ts";

describe("Currency", () => {
  it("constructs currencies with code, base, and exponent", () => {
    const usd = Currency.make("USD", 10n, 2);
    expect(usd.code).toBe("USD");
    expect(usd.base).toBe(10n);
    expect(usd.exponent).toBe(2);
    expect(Currency.isCurrency(usd)).toBe(true);
  });

  it("represents non-decimal, zero-decimal, and three-decimal currencies", () => {
    const mga = Currency.make("MGA", 5n, 1);
    const jpy = Currency.make("JPY", 10n, 0);
    const kwd = Currency.make("KWD", 10n, 3);
    expect(Currency.isCurrency(mga)).toBe(true);
    expect(jpy.exponent).toBe(0);
    expect(kwd.exponent).toBe(3);
  });

  it("compares by value with Equal and Hash", () => {
    const a = Currency.make("USD", 10n, 2);
    const b = Currency.make("USD", 10n, 2);
    const otherCode = Currency.make("EUR", 10n, 2);
    const otherBase = Currency.make("USD", 5n, 2);
    const otherExponent = Currency.make("USD", 10n, 0);
    expect(Equal.equals(a, b)).toBe(true);
    expect(Equal.equals(a, otherCode)).toBe(false);
    expect(Equal.equals(a, otherBase)).toBe(false);
    expect(Equal.equals(a, otherExponent)).toBe(false);
    expect(Hash.hash(a)).toBe(Hash.hash(b));
  });

  it.effect("decodes and encodes values through Schema", () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(Currency.Schema)({
        code: "USD",
        base: 10n,
        exponent: 2,
      });

      const expected = Currency.make("USD", 10n, 2);
      expect(Equal.equals(decoded, expected)).toBe(true);
      expect(Currency.isCurrency(decoded)).toBe(true);
      const encoded = yield* Schema.encodeEffect(Currency.Schema)(expected);
      expect(encoded).toEqual({
        code: "USD",
        base: 10n,
        exponent: 2,
      });
    }),
  );

  it("rejects invalid encoded values", () => {
    const invalidCode = Schema.decodeOption(Currency.Schema)({
      code: "usd",
      base: 10n,
      exponent: 2,
    });

    const invalidBase = Schema.decodeOption(Currency.Schema)({
      code: "USD",
      base: 1n,
      exponent: 2,
    });

    const invalidExponent = Schema.decodeOption(Currency.Schema)({
      code: "USD",
      base: 10n,
      exponent: -1,
    });

    expect(Option.isNone(invalidCode)).toBe(true);
    expect(Option.isNone(invalidBase)).toBe(true);
    expect(Option.isNone(invalidExponent)).toBe(true);
  });
});

describe("ISO-4217 currency modules", () => {
  it("matches Currency.make for required decimal currencies", () => {
    expect(Equal.equals(USD, Currency.make("USD", 10n, 2))).toBe(true);
    expect(Equal.equals(EUR, Currency.make("EUR", 10n, 2))).toBe(true);
    expect(Equal.equals(GBP, Currency.make("GBP", 10n, 2))).toBe(true);
    expect(Equal.equals(INR, Currency.make("INR", 10n, 2))).toBe(true);
  });

  it("models zero-decimal, three-decimal, and non-decimal currencies", () => {
    expect(JPY.exponent).toBe(0);
    expect(KRW.exponent).toBe(0);
    expect(BHD.exponent).toBe(3);
    expect(KWD.exponent).toBe(3);
    expect(MGA.base).toBe(5n);
    expect(MGA.exponent).toBe(1);
    expect(MRU.base).toBe(5n);
    expect(MRU.exponent).toBe(1);
  });

  it("re-exports the same values through the currencies barrel", () => {
    expect(Currencies.USD).toBe(USD);
    expect(Currencies.EUR).toBe(EUR);
    expect(Currencies.GBP).toBe(GBP);
    expect(Currencies.JPY).toBe(JPY);
    expect(Currencies.KRW).toBe(KRW);
    expect(Currencies.INR).toBe(INR);
    expect(Currencies.BHD).toBe(BHD);
    expect(Currencies.KWD).toBe(KWD);
    expect(Currencies.MGA).toBe(MGA);
    expect(Currencies.MRU).toBe(MRU);
  });

  it("contains valid currencies with unique codes in the barrel", () => {
    const currencies = Record.values(Currencies);
    expect(Array.length(currencies)).toBeGreaterThanOrEqual(10);
    expect(Array.every(currencies, (currency) => Currency.isCurrency(currency))).toBe(true);
    expect(new Set(Array.map(currencies, (currency) => currency.code)).size).toBe(
      Array.length(currencies),
    );
  });
});
