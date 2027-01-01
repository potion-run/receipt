import { describe, expect, expectTypeOf, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit arithmetic
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Count from "../../src/units/Count.ts";
import * as Duration from "../../src/units/Duration.ts";
import * as Length from "../../src/units/Length.ts";
import * as Mass from "../../src/units/Mass.ts";
import * as Quantity from "../../src/units/Quantity.ts";
import * as Unit from "../../src/units/Unit.ts";
import * as Volume from "../../src/units/Volume.ts";

describe("Quantity construction and representation", () => {
  it("constructs canonical rational quantities from bigint, number, string, and Rational inputs", () => {
    const twoKg = Mass.kg(2);
    const decimal = Mass.kilograms("1.35");
    const fraction = Volume.liters("3/2");
    const half = Count.dozen(0.5);
    const rational = Mass.grams(Rational.makeUnsafe(5n, 2n));

    expect(Quantity.isQuantity(twoKg)).toBe(true);
    expect(Quantity.isQuantity({})).toBe(false);
    expect(twoKg.dimension).toBe("Mass");
    expect(twoKg.unit.symbol).toBe("kg");
    expect(twoKg.value.numerator).toBe(2n);
    expect(twoKg.value.denominator).toBe(1n);
    expect(Rational.format(decimal.value)).toBe("27/20");
    expect(Rational.format(fraction.value)).toBe("3/2");
    expect(Rational.format(half.value)).toBe("1/2");
    expect(Rational.format(rational.value)).toBe("5/2");
    expect(Rational.format(Quantity.zero(Mass.gram).value)).toBe("0/1");
  });

  it("builds custom units into quantities", () => {
    const widget = Unit.custom("Widget", "wdg", Rational.makeUnsafe(2n, 1n));
    const quantity = Quantity.make(widget, 3n);

    expect(quantity.dimension).toBe("Widget");
    expect(quantity.unit.symbol).toBe("wdg");
    expect(Rational.format(quantity.value)).toBe("3/1");
    expect(Rational.format(Quantity.valueIn(quantity, widget))).toBe("3/1");
    expect(Quantity.toBase(quantity).numerator).toBe(6n);
  });

  it("supports Pipeable, Inspectable, and toString representations", () => {
    const quantity = Mass.kg(1);

    expect(quantity.toString()).toBe("Quantity(Mass 1/1 kg)");
    expect(quantity.toJSON()).toEqual({
      _id: "recipt/Quantity",
      dimension: "Mass",
      unit: {
        dimension: "Mass",
        symbol: "kg",
        factor: { numerator: "1000", denominator: "1" },
      },
      value: { numerator: "1", denominator: "1" },
    });
    expect(quantity.pipe(Quantity.add(Mass.grams(500))).unit.symbol).toBe("kg");
  });
});

describe("Quantity equality, hashing, and ordering", () => {
  it("compares physical values across compatible units", () => {
    const kilograms = Mass.kg(1);
    const grams = Mass.g(1000);
    const pounds = Mass.toPounds(kilograms);

    expect(Equal.equals(kilograms, grams)).toBe(true);
    expect(Equal.equals(kilograms, pounds)).toBe(true);
    expect(Equal.equals(kilograms, Mass.lb(1))).toBe(false);
    expect(Hash.hash(kilograms)).toBe(Hash.hash(grams));
    expect(Hash.hash(kilograms)).toBe(Hash.hash(pounds));
  });

  it("orders quantities of the same dimension by exact physical value", () => {
    expect(Quantity.Order(Mass.kg(1), Mass.lb(3))).toBe(-1);
    expect(Quantity.Order(Mass.lb(3), Mass.kg(1))).toBe(1);
    expect(Quantity.Order(Mass.kg(1), Mass.g(1000))).toBe(0);
    expect(Quantity.compare(Mass.kg(1), Mass.lb(3))).toBe(-1);
  });
});

describe("Quantity arithmetic", () => {
  it("adds and subtracts mixed compatible units exactly", () => {
    const sum = Quantity.add(Mass.kg(1), Mass.lb(1));

    expect(sum.unit.symbol).toBe("kg");
    expect(Rational.format(Mass.inGrams(sum))).toBe("145359237/100000");
    expect(Equal.equals(Quantity.subtract(sum, Mass.lb(1)), Mass.kg(1))).toBe(true);
    expect(Equal.equals(Mass.kg(1).pipe(Quantity.add(Mass.g(500))), Mass.g(1500))).toBe(true);
    expect(Equal.equals(Mass.kg(1).pipe(Quantity.subtract(Mass.g(250))), Mass.g(750))).toBe(true);
  });

  it("scales, takes ratios, negates, and inspects signs", () => {
    const scaled = Quantity.scale(Mass.kg(1), Rational.makeUnsafe(3n, 2n));

    expect(Rational.format(scaled.value)).toBe("3/2");
    expect(Rational.format(Quantity.valueIn(Mass.kg(1), Mass.g))).toBe("1000/1");
    expect(Equal.equals(Quantity.scale(Mass.kg(1), 2n), Mass.kg(2))).toBe(true);
    expect(Equal.equals(Mass.kg(1).pipe(Quantity.scale(2n)), Mass.kg(2))).toBe(true);
    expect(Rational.format(Quantity.ratio(Mass.kg(1), Mass.g(250)))).toBe("4/1");
    expect(Rational.format(Quantity.ratio(Mass.lb(1), Mass.oz(1)))).toBe("16/1");
    expect(Equal.equals(Quantity.negate(Mass.kg(1)), Quantity.scale(Mass.kg(1), -1n))).toBe(true);
    expect(Equal.equals(Quantity.abs(Quantity.negate(Mass.kg(1))), Mass.kg(1))).toBe(true);
    expect(Quantity.isZero(Quantity.zero(Mass.kg))).toBe(true);
    expect(Quantity.isPositive(Mass.kg(1))).toBe(true);
    expect(Quantity.isNegative(Quantity.negate(Mass.kg(1)))).toBe(true);
  });
});

describe("SI and imperial conversions", () => {
  it("converts Mass between grams, kilograms, ounces, and pounds exactly", () => {
    expect(Equal.equals(Mass.kg(1), Mass.g(1000))).toBe(true);
    expect(Equal.equals(Mass.pounds(1), Mass.ounces(16))).toBe(true);
    expect(Rational.format(Mass.inKilograms(Mass.pounds(1)))).toBe("45359237/100000000");
    expect(Rational.format(Mass.inPounds(Mass.kg(1)))).toBe("100000000/45359237");

    const pounds = Mass.inPounds(Mass.kg(1));
    const roundTrip = Mass.pounds(pounds);

    expect(Equal.equals(roundTrip, Mass.kg(1))).toBe(true);
    expect(Mass.toPounds(Mass.kg(1)).unit.symbol).toBe("lb");
    expect(Rational.format(Mass.inOunces(Mass.pound(1)))).toBe("16/1");
  });

  it("converts Volume between milliliters, liters, and US fluid ounces exactly", () => {
    expect(Equal.equals(Volume.l(1), Volume.ml(1000))).toBe(true);
    expect(Rational.format(Volume.inFluidOunces(Volume.l(1)))).toBe("16000000000/473176473");
    expect(Rational.format(Volume.inMilliliters(Volume.flOz(1)))).toBe("473176473/16000000");

    const fluidOunces = Volume.inFluidOunces(Volume.l(1));
    const roundTrip = Volume.flOz(fluidOunces);

    expect(Equal.equals(roundTrip, Volume.l(1))).toBe(true);
    expect(Volume.toFluidOunces(Volume.l(1)).unit.symbol).toBe("flOz");
  });

  it("converts Length between metric and imperial units exactly", () => {
    expect(Equal.equals(Length.m(1), Length.cm(100))).toBe(true);
    expect(Equal.equals(Length.m(1), Length.mm(1000))).toBe(true);
    expect(Equal.equals(Length.ft(1), Length.inch(12))).toBe(true);
    expect(Rational.format(Length.inInches(Length.m(1)))).toBe("5000/127");
    expect(Rational.format(Length.inFeet(Length.inch(12)))).toBe("1/1");

    const inches = Length.inInches(Length.m(1));
    const roundTrip = Length.inch(inches);

    expect(Equal.equals(roundTrip, Length.m(1))).toBe(true);
    expect(Length.toInches(Length.m(1)).unit.symbol).toBe("in");
    expect(Length.toFeet(Length.ft(1)).unit.symbol).toBe("ft");
  });

  it("converts Duration across milliseconds, seconds, minutes, hours, and days", () => {
    expect(Equal.equals(Duration.h(1), Duration.min(60))).toBe(true);
    expect(Equal.equals(Duration.min(1), Duration.s(60))).toBe(true);
    expect(Equal.equals(Duration.day(1), Duration.h(24))).toBe(true);
    expect(Equal.equals(Duration.s(1), Duration.ms(1000))).toBe(true);
    expect(Rational.format(Duration.inHours(Duration.min(90)))).toBe("3/2");
    expect(Duration.toMinutes(Duration.h(1)).unit.symbol).toBe("min");
    expect(Equal.equals(Duration.toMinutes(Duration.h(1)), Duration.min(60))).toBe(true);
  });

  it("converts Count between each, pack, and dozen", () => {
    expect(Equal.equals(Count.dozen(1), Count.each(12))).toBe(true);
    expect(Equal.equals(Count.dozen(1), Count.pack(1))).toBe(true);
    expect(Rational.format(Count.inEach(Count.pack(2)))).toBe("24/1");
    expect(Rational.format(Count.inDozens(Count.each(24)))).toBe("2/1");
    expect(Count.toDozens(Count.each(24)).unit.symbol).toBe("dozen");
    expect(Equal.equals(Count.toDozens(Count.each(24)), Count.dozen(2))).toBe(true);
  });
});

describe("Quantity Schema", () => {
  it.effect("round-trips quantities through Schema preserves equality and unit metadata", () =>
    Effect.gen(function* () {
      const quantity = Mass.kg("1.35");
      const encoded = yield* Schema.encodeEffect(Quantity.Schema)(quantity);

      expect(encoded).toEqual({
        unit: {
          dimension: "Mass",
          symbol: "kg",
          factor: { numerator: 1000n, denominator: 1n },
        },
        value: { numerator: 27n, denominator: 20n },
      });

      const decoded = yield* Schema.decodeEffect(Quantity.Schema)(encoded);

      expect(Quantity.isQuantity(decoded)).toBe(true);
      expect(Equal.equals(decoded, quantity)).toBe(true);
      expect(decoded.unit.symbol).toBe("kg");

      const invalid = yield* Effect.exit(
        Schema.decodeEffect(Quantity.Schema)({
          unit: {
            dimension: "Mass",
            symbol: "kg",
            factor: { numerator: 1000n, denominator: 1n },
          },
          value: { numerator: 1n, denominator: 0n },
        }),
      );

      expect(Predicate.isTagged(invalid, "Failure")).toBe(true);
    }),
  );
});

describe("Quantity dimensional safety", () => {
  it("rejects mixing Mass and Volume at compile time", () => {
    expectTypeOf<Quantity.Quantity<"Mass">>().not.toExtend<Quantity.Quantity<"Volume">>();
    expectTypeOf<Quantity.Quantity<"Volume">>().not.toExtend<Quantity.Quantity<"Mass">>();
    expectTypeOf<Quantity.Quantity<"Mass">>().not.toEqualTypeOf<Quantity.Quantity<"Volume">>();
    expectTypeOf(Mass.kilograms(1)).not.toEqualTypeOf(Volume.liters(1));
    expectTypeOf(Quantity.add(Mass.kilograms(1))).not.toExtend<
      (self: Quantity.Quantity<"Volume">) => Quantity.Quantity<"Volume">
    >();
  });

  it("preserves dimensions through arithmetic and conversion", () => {
    const sum = Quantity.add(Mass.kilograms(1), Mass.pounds(2));
    const converted = Mass.toPounds(sum);

    expectTypeOf(sum).toEqualTypeOf<Quantity.Quantity<"Mass">>();
    expectTypeOf(converted).toEqualTypeOf<Quantity.Quantity<"Mass">>();
    expectTypeOf(Quantity.ratio(sum, Mass.grams(1))).toEqualTypeOf<Rational.Rational>();
    expectTypeOf(Quantity.add(Mass.kilograms(1))).toExtend<
      (self: Quantity.Quantity<"Mass">) => Quantity.Quantity<"Mass">
    >();
  });
});
