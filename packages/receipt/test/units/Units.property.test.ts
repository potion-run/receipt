import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import { describe, expect, expectTypeOf, it } from "vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary and effect/Rational are the pinned property-testing and exact-rate APIs
import * as Currency from "../../src/money/Currency.ts";
import type { InvalidScaleError } from "../../src/money/Error.ts";
import * as Money from "../../src/money/Money.ts";
import * as Rounding from "../../src/money/Rounding.ts";
import * as Duration from "../../src/units/Duration.ts";
import * as Mass from "../../src/units/Mass.ts";
import type * as Quantity from "../../src/units/Quantity.ts";
import * as Rate from "../../src/units/Rate.ts";

const usd: Currency.Currency<"USD"> = Currency.make("USD", 10n, 2);

const eur: Currency.Currency<"EUR"> = Currency.make("EUR", 10n, 2);

const jpy: Currency.Currency<"JPY"> = Currency.make("JPY", 10n, 0);

const kwd: Currency.Currency<"KWD"> = Currency.make("KWD", 10n, 3);

const mga: Currency.Currency<"MGA"> = Currency.make("MGA", 5n, 1);

const currencies: ReadonlyArray<Currency.Currency<string>> = [usd, eur, jpy, kwd, mga];

const currencyArb: Arbitrary.Arbitrary<Currency.Currency<string>> = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: currencies.length - 1 })),
  ),
  (index) => currencies[index],
);

const amountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -5000n, maximum: 5000n })),
);

const scaleArb = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })));

const moneyArb: Arbitrary.Arbitrary<Money.Money<string>> = Arbitrary.map(
  Arbitrary.all([currencyArb, amountArb, scaleArb]),
  ([currency, amount, scale]) => Effect.runSync(Money.make(currency, amount, scale)),
);

const nonzeroMoneyArb = Arbitrary.filter(moneyArb, (money) => money.amount !== 0n);

const numeratorArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -10000n, maximum: 10000n })),
);

const positiveNumeratorArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 10000n })),
);

const denominatorArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 1000n })),
);

const rationalArb = Arbitrary.map(
  Arbitrary.all([numeratorArb, denominatorArb]),
  ([numerator, denominator]) => Rational.makeUnsafe(numerator, denominator),
);

const positiveRationalArb = Arbitrary.map(
  Arbitrary.all([positiveNumeratorArb, denominatorArb]),
  ([numerator, denominator]) => Rational.makeUnsafe(numerator, denominator),
);

const massArb = Arbitrary.map(positiveRationalArb, (value) => Mass.kg(value));

const durationArb = Arbitrary.map(positiveRationalArb, (value) => Duration.h(value));

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 40,
      seed: "recipt-units",
    }),
  );

  expect(result._tag).toBe("Passed");
};

describe("Rate flip invariants", () => {
  it("evaluates at(per(a, b), b) to a exactly without drift", () => {
    runProperty(Arbitrary.all([moneyArb, massArb]), ([money, mass]) => {
      const rate = Rate.per(money, mass);

      return Effect.map(
        Rate.at(rate, mass),
        (applied) =>
          Equal.equals(applied, money) &&
          applied.amount === money.amount &&
          applied.scale === money.scale,
      );
    });
  });

  it("inverts a rate back to the exact denominator quantity", () => {
    runProperty(Arbitrary.all([nonzeroMoneyArb, massArb]), ([money, mass]) => {
      const inverted = Rate.invert(Rate.per(money, mass));
      const applied = Rate.at(inverted, money);

      return Equal.equals(applied, mass) && Rational.equals(applied.value, mass.value);
    });
  });

  it("composes rates through matching measures and preserves exact round-trips", () => {
    runProperty(Arbitrary.all([moneyArb, massArb, durationArb]), ([money, mass, duration]) => {
      const first = Rate.per(money, mass);
      const second = Rate.per(mass, duration);
      const composed = Rate.compose(first, second);
      const piped = first.pipe(Rate.compose(second));

      return Effect.map(
        Rate.at(composed, duration),
        (applied) =>
          Equal.equals(composed, piped) &&
          Equal.equals(applied, money) &&
          applied.amount === money.amount &&
          applied.scale === money.scale,
      );
    });
  });

  it("round-trips kg -> lb -> kg exactly in Rational", () => {
    runProperty(rationalArb, (value) => {
      const kilograms = Mass.kg(value);
      const pounds = Mass.toPounds(kilograms);
      const back = Mass.toKilograms(pounds);

      return (
        Equal.equals(back, kilograms) &&
        Rational.equals(back.value, value) &&
        Rational.equals(Mass.inKilograms(pounds), value)
      );
    });
  });
});

describe("Rate bridge and algebra", () => {
  it("bridges Money rates into rounded Money and preserves exact unit conversion", () => {
    const price = Effect.runSync(Money.make(usd, 600n, 2));
    const rate = Rate.per(price, Mass.kg(1));

    expectTypeOf(Rate.at(rate, Mass.g(500))).toEqualTypeOf<
      Effect.Effect<Money.Money<"USD">, InvalidScaleError>
    >();

    const halfKilogram = Effect.runSync(Rate.at(rate, Mass.g(500)));
    expect(halfKilogram.amount).toBe(300n);
    expect(halfKilogram.scale).toBe(2);
    expect(Equal.equals(halfKilogram, Effect.runSync(Money.make(usd, 300n, 2)))).toBe(true);
  });

  it("rounds monetary results with an explicit or ambient policy", () => {
    const price = Effect.runSync(Money.make(usd, 100n, 2));
    const rate = Rate.per(price, Mass.kg(3));

    const halfEven = Effect.runSync(Rate.at(rate, Mass.kg(1)));
    const ceil = Effect.runSync(Rate.at(rate, Mass.kg(1), "ceil"));

    const ambient = Effect.runSync(
      Effect.provideService(Rate.at(rate, Mass.kg(1)), Rounding.RoundingPolicy, "ceil"),
    );

    const exact = Effect.runSync(Rate.at(rate, Mass.kg(3)));

    expect(halfEven.amount).toBe(33n);
    expect(ceil.amount).toBe(34n);
    expect(ambient.amount).toBe(34n);
    expect(exact.amount).toBe(100n);
  });

  it("supports exact scalar rates, equality, hashing, and inspection", () => {
    const fiveHalves = Rate.per(5n, 2n);
    const sameRate = Rate.per(Rational.makeUnsafe(10n, 4n), Rational.fromBigInt(1n));

    expect(Rational.format(fiveHalves.value)).toBe("5/2");
    expect(Rational.format(Rate.at(fiveHalves, 4n))).toBe("10/1");
    expect(Rational.format(Rate.at(Rate.invert(fiveHalves), 5n))).toBe("2/1");
    expect(Rational.format(Rate.compose(Rate.per(2n, 3n), Rate.per(3n, 5n)).value)).toBe("2/5");
    expect(Equal.equals(fiveHalves, sameRate)).toBe(true);
    expect(Hash.hash(fiveHalves)).toBe(Hash.hash(sameRate));
    expect(Rate.isRate(fiveHalves)).toBe(true);
    expect(Rate.isRate({})).toBe(false);
    expect(fiveHalves.toJSON()).toEqual({
      _id: "recipt/Rate",
      numerator: "scalar",
      denominator: "scalar",
      value: { numerator: "5", denominator: "2" },
    });
    expect(fiveHalves.toString()).toBe("Rate(5/2 scalar/scalar)");
  });

  it("treats physically equal rates as equal across unit representations", () => {
    const price = Effect.runSync(Money.make(usd, 500n, 2));
    const perKilogram = Rate.per(price, Mass.kg(1));
    const perGram = Rate.per(price, Mass.g(1000));

    expect(Equal.equals(perKilogram, perGram)).toBe(true);
    expect(Hash.hash(perKilogram)).toBe(Hash.hash(perGram));
    expect(
      Equal.equals(
        Effect.runSync(Rate.at(perKilogram, Mass.kg(1))),
        Effect.runSync(Rate.at(perGram, Mass.kg(1))),
      ),
    ).toBe(true);
  });

  it("rejects incompatible measures and zero denominators", () => {
    const price = Effect.runSync(Money.make(usd, 500n, 2));
    const rate = Rate.per(price, Mass.kg(1));
    const wideRate: Rate.Rate<Money.Money<string>, Quantity.Quantity<string>> = rate;

    const mismatched: Rate.Rate<Quantity.Quantity<string>, Quantity.Quantity<string>> = Rate.per(
      Duration.h(1),
      Mass.kg(1),
    );

    expect(() => Rate.per(price, Mass.kg(0))).toThrow(RangeError);
    expect(Effect.runSync(Rate.at(rate, Mass.lb(1))).amount).toBe(227n);
    expect(() => Rate.at(wideRate, Duration.s(1))).toThrow(RangeError);
    expect(() => Rate.compose(wideRate, mismatched)).toThrow(RangeError);
    expect(() => Rate.invert(Rate.per(0n, 2n))).toThrow(RangeError);
  });
});
