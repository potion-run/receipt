import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
// SAFETY: @effect-diagnostics unstableApiUsage:off - effect/Rational is pinned by the workspace catalog for exact monetary arithmetic
import * as BigDecimal from "effect/BigDecimal";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { pipe } from "effect/Function";
import * as Hash from "effect/Hash";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Currency from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Rounding from "../../src/money/Rounding.ts";

const usd = Currency.make("USD", 10n, 2);

const eur = Currency.make("EUR", 10n, 2);

const jpy = Currency.make("JPY", 10n, 0);

const kwd = Currency.make("KWD", 10n, 3);

const mga = Currency.make("MGA", 5n, 1);

const makeMoney = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
  scale: number = currency.exponent,
) => Effect.runSync(Money.make(currency, amount, scale));

const asWideCurrency = <C extends string>(
  currency: Currency.Currency<C>,
): Currency.Currency<string> => currency;

describe("Money constructors and representation", () => {
  it("creates a decimal money value and exposes its snapshot", () => {
    const money = makeMoney(usd, 1050n);
    expect(Money.isMoney(money)).toBe(true);
    expect(money.amount).toBe(1050n);
    expect(money.currency).toBe(usd);
    expect(money.scale).toBe(2);
    expect(Money.toSnapshot(money)).toEqual({
      amount: 1050n,
      currency: usd,
      scale: 2,
    });
  });

  it.effect(
    "creates values from minor units and zero for decimal, zero-decimal, three-decimal, and non-decimal currencies",
    () =>
      Effect.gen(function* () {
        const usdMoney = yield* Money.fromMinorUnits(usd, 1050n);
        const jpyMoney = yield* Money.fromMinorUnits(jpy, 1000n);
        const kwdMoney = yield* Money.fromMinorUnits(kwd, 1234n);
        const mgaMoney = yield* Money.fromMinorUnits(mga, 13n);
        expect(usdMoney.scale).toBe(2);
        expect(jpyMoney.scale).toBe(0);
        expect(kwdMoney.scale).toBe(3);
        expect(mgaMoney.scale).toBe(1);
        expect(mgaMoney.currency.base).toBe(5n);
        const zeroUsd = yield* Money.zero(usd);
        const zeroJpy = yield* Money.zero(jpy);
        const zeroKwd = yield* Money.zero(kwd);
        expect(zeroUsd).toMatchObject({ amount: 0n, scale: 2 });
        expect(zeroJpy).toMatchObject({ amount: 0n, scale: 0 });
        expect(zeroKwd).toMatchObject({ amount: 0n, scale: 3 });
      }),
  );

  it.effect("creates values from BigDecimal including non-decimal currencies", () =>
    Effect.gen(function* () {
      const usdMoney = yield* Money.fromBigDecimal(usd, BigDecimal.fromStringUnsafe("10.50"));

      const jpyMoney = yield* Money.fromBigDecimal(jpy, BigDecimal.fromStringUnsafe("100"));

      const kwdMoney = yield* Money.fromBigDecimal(kwd, BigDecimal.fromStringUnsafe("1.234"));

      const mgaMoney = yield* Money.fromBigDecimal(mga, BigDecimal.fromStringUnsafe("2.6"));
      const expanded = yield* Money.fromBigDecimal(usd, BigDecimal.make(1n, -2));
      expect(usdMoney).toMatchObject({ amount: 1050n, scale: 2 });
      expect(jpyMoney).toMatchObject({ amount: 100n, scale: 0 });
      expect(kwdMoney).toMatchObject({ amount: 1234n, scale: 3 });
      expect(mgaMoney).toMatchObject({ amount: 13n, scale: 1 });
      expect(expanded).toMatchObject({ amount: 100n, scale: 0 });
    }),
  );

  it("rejects invalid scales and non-representable decimal amounts with tagged errors", () => {
    const negativeScale = Money.make(usd, 1n, -1).pipe(Effect.flip, Effect.runSync);
    const fractionalScale = Money.make(usd, 1n, 1.5).pipe(Effect.flip, Effect.runSync);

    const nonRepresentable = Money.fromBigDecimal(mga, BigDecimal.fromStringUnsafe("0.1")).pipe(
      Effect.flip,
      Effect.runSync,
    );

    expect(negativeScale._tag).toBe("InvalidScaleError");
    expect(negativeScale.scale).toBe(-1);
    expect(fractionalScale._tag).toBe("InvalidScaleError");
    expect(fractionalScale.scale).toBe(1.5);
    expect(nonRepresentable._tag).toBe("InvalidAmountError");
    expect(nonRepresentable).toHaveProperty("amount", "0.1");
  });

  it.effect("formats decimal, zero-decimal, three-decimal, and non-decimal values", () =>
    Effect.gen(function* () {
      const usdMoney = makeMoney(usd, 1050n);
      const negative = makeMoney(usd, -1n);
      const jpyMoney = makeMoney(jpy, 100n);
      const kwdMoney = makeMoney(kwd, 1234n);
      const mgaMoney = makeMoney(mga, 13n);
      const usdDecimal = yield* Money.toDecimal(usdMoney);
      const negativeDecimal = yield* Money.toDecimal(negative);
      const jpyDecimal = yield* Money.toDecimal(jpyMoney);
      const kwdDecimal = yield* Money.toDecimal(kwdMoney);
      expect(usdDecimal).toBe("10.50");
      expect(negativeDecimal).toBe("-0.01");
      expect(jpyDecimal).toBe("100");
      expect(kwdDecimal).toBe("1.234");
      expect(Money.toUnits(usdMoney)).toEqual([10n, 50n]);
      expect(Money.toUnits(jpyMoney)).toEqual([100n, 0n]);
      expect(Money.toUnits(kwdMoney)).toEqual([1n, 234n]);
      expect(Money.toUnits(mgaMoney)).toEqual([2n, 3n]);
      const nonDecimalError = yield* Money.toDecimal(mgaMoney).pipe(Effect.flip);
      expect(nonDecimalError._tag).toBe("InvalidAmountError");
      expect(nonDecimalError.amount).toBe("13");
    }),
  );
});

describe("Money scale operations", () => {
  it.effect("normalizes scales to the maximum scale", () =>
    Effect.gen(function* () {
      const low = makeMoney(usd, 100n, 2);
      const high = makeMoney(usd, 1000n, 3);
      const normalized = yield* Money.normalizeScale([low, high]);
      expect(Money.toSnapshot(normalized[0])).toMatchObject({ amount: 1000n, scale: 3 });
      expect(Money.toSnapshot(normalized[1])).toMatchObject({ amount: 1000n, scale: 3 });

      const error = yield* Effect.flip(
        Money.normalizeScale([makeMoney(usd, 1n), makeMoney(eur, 1n)]),
      );

      expect(error._tag).toBe("CurrencyMismatchError");
      expect(error.expected).toBe("USD");
      expect(error.actual).toBe("EUR");
    }),
  );

  it.effect("transforms scales exactly upward and with rounding downward", () =>
    Effect.gen(function* () {
      const money = makeMoney(usd, 1050n, 2);
      const up = yield* Money.transformScale(money, 4);
      const down = yield* Money.transformScale(up, 2);
      expect(Money.toSnapshot(up)).toMatchObject({ amount: 105000n, scale: 4 });
      expect(Money.toSnapshot(down)).toMatchObject({ amount: 1050n, scale: 2 });
      const tie = makeMoney(usd, 25n, 2);
      const tieHalfEven = yield* Money.transformScale(tie, 1);
      const tieHalfCeil = yield* Money.transformScale(tie, 1, "half-ceil");
      expect(Money.toSnapshot(tieHalfEven)).toMatchObject({
        amount: 2n,
        scale: 1,
      });
      expect(Money.toSnapshot(tieHalfCeil)).toMatchObject({
        amount: 3n,
        scale: 1,
      });
      const invalidScale = yield* Effect.flip(Money.transformScale(money, -1));
      expect(invalidScale._tag).toBe("InvalidScaleError");
    }),
  );

  it("trims scales to the currency exponent and preserves monetary equivalence", () => {
    const trailing = makeMoney(usd, 55550n, 4);
    const integer = makeMoney(usd, 500000n, 5);
    const zero = makeMoney(usd, 0n, 5);
    const mgaMoney = makeMoney(mga, 50n, 2);
    expect(Money.toSnapshot(Money.trimScale(trailing))).toMatchObject({ amount: 5555n, scale: 3 });
    expect(Money.toSnapshot(Money.trimScale(integer))).toMatchObject({ amount: 500n, scale: 2 });
    expect(Money.toSnapshot(Money.trimScale(zero))).toMatchObject({ amount: 0n, scale: 5 });
    expect(Money.toSnapshot(Money.trimScale(mgaMoney))).toMatchObject({ amount: 10n, scale: 1 });
    expect(Equal.equals(trailing, Money.trimScale(trailing))).toBe(true);
    expect(Equal.equals(mgaMoney, Money.trimScale(mgaMoney))).toBe(true);
  });
});

describe("Money arithmetic", () => {
  it.effect("adds and subtracts with scale normalization and dual signatures", () =>
    Effect.gen(function* () {
      const left = makeMoney(usd, 1000n, 2);
      const right = makeMoney(usd, 105n, 3);
      const sum = yield* Money.add(left, right);
      expect(Money.toSnapshot(sum)).toMatchObject({ amount: 10105n, scale: 3 });
      const pipedSum = yield* pipe(left, Money.add(right));
      expect(Equal.equals(sum, pipedSum)).toBe(true);
      const difference = yield* Money.subtract(sum, right);
      expect(Money.toSnapshot(difference)).toMatchObject({ amount: 10000n, scale: 3 });
      const pipedDifference = yield* pipe(sum, Money.subtract(right));
      expect(Equal.equals(difference, pipedDifference)).toBe(true);
    }),
  );

  it.effect("adds non-decimal MGA values using base five", () =>
    Effect.gen(function* () {
      const left = makeMoney(mga, 5n, 1);
      const right = makeMoney(mga, 3n, 1);
      const sum = yield* Money.add(left, right);
      expect(Money.toUnits(sum)).toEqual([1n, 3n]);
      expect(Money.hasSubUnits(sum)).toBe(true);
    }),
  );

  it("reports currency mismatches through typed errors", () => {
    const usdMoney = makeMoney(asWideCurrency(usd), 100n);
    const eurMoney = makeMoney(asWideCurrency(eur), 100n);
    const addError = Money.add(usdMoney, eurMoney).pipe(Effect.flip, Effect.runSync);
    const subtractError = Money.subtract(usdMoney, eurMoney).pipe(Effect.flip, Effect.runSync);
    const compareError = Money.compare(usdMoney, eurMoney).pipe(Effect.flip, Effect.runSync);
    expect(addError._tag).toBe("CurrencyMismatchError");
    expect(addError.expected).toBe("USD");
    expect(addError.actual).toBe("EUR");
    expect(subtractError._tag).toBe("CurrencyMismatchError");
    expect(compareError._tag).toBe("CurrencyMismatchError");
  });

  it.effect("multiplies by bigint and Rational with explicit and ambient rounding", () =>
    Effect.gen(function* () {
      const money = makeMoney(usd, 400n, 2);
      const scaled = yield* Money.multiply(money, 4n);
      expect(Money.toSnapshot(scaled)).toMatchObject({ amount: 1600n, scale: 2 });
      const piped = yield* pipe(money, Money.multiply(-1n));
      expect(Money.toSnapshot(piped)).toMatchObject({ amount: -400n, scale: 2 });

      const third = yield* Money.multiply(makeMoney(usd, 1000n), Rational.makeUnsafe(1n, 3n));

      expect(Money.toSnapshot(third)).toMatchObject({ amount: 333n, scale: 2 });
      const tie = makeMoney(usd, 5n, 2);
      const even = yield* Money.multiply(tie, Rational.makeUnsafe(1n, 2n));
      const ceil = yield* Money.multiply(tie, Rational.makeUnsafe(1n, 2n), "half-ceil");

      const ambient = yield* Effect.provideService(
        Money.multiply(tie, Rational.makeUnsafe(1n, 2n)),
        Rounding.RoundingPolicy,
        "half-ceil",
      );

      expect(even.amount).toBe(2n);
      expect(ceil.amount).toBe(3n);
      expect(ambient.amount).toBe(3n);
    }),
  );

  it("negates and takes absolute values", () => {
    const money = makeMoney(usd, -1050n);
    expect(Money.negate(money).amount).toBe(1050n);
    expect(Money.abs(money).amount).toBe(1050n);
    expect(Money.abs(makeMoney(usd, 1050n)).amount).toBe(1050n);
  });
});

describe("Money predicates, comparisons, and instances", () => {
  it.effect("compares values across scales", () =>
    Effect.gen(function* () {
      const tenDollars = makeMoney(usd, 1000n, 2);
      const tenDollarsAtScale3 = makeMoney(usd, 10000n, 3);
      const fiveDollars = makeMoney(usd, 500n, 2);
      expect(Money.equal(tenDollars, tenDollarsAtScale3)).toBe(true);
      expect(Money.equal(tenDollars, fiveDollars)).toBe(false);
      const equalComparison = yield* Money.compare(tenDollars, tenDollarsAtScale3);
      const greaterComparison = yield* Money.compare(tenDollars, fiveDollars);
      const isLess = yield* Money.lessThan(fiveDollars, tenDollars);
      const isLessOrEqual = yield* Money.lessThanOrEqual(tenDollars, tenDollarsAtScale3);
      const isGreater = yield* Money.greaterThan(tenDollars, fiveDollars);
      const isGreaterOrEqual = yield* Money.greaterThanOrEqual(fiveDollars, tenDollars);
      const pipedLess = yield* pipe(fiveDollars, Money.lessThan(tenDollars));
      expect(equalComparison).toBe(0);
      expect(greaterComparison).toBe(1);
      expect(isLess).toBe(true);
      expect(isLessOrEqual).toBe(true);
      expect(isGreater).toBe(true);
      expect(isGreaterOrEqual).toBe(false);
      expect(pipedLess).toBe(true);
    }),
  );

  it("evaluates sign, subunit, and currency predicates", () => {
    expect(Money.isZero(makeMoney(usd, 0n))).toBe(true);
    expect(Money.isZero(makeMoney(usd, 1n))).toBe(false);
    expect(Money.isPositive(makeMoney(usd, 1n))).toBe(true);
    expect(Money.isPositive(makeMoney(usd, -1n))).toBe(false);
    expect(Money.isNegative(makeMoney(usd, -1n))).toBe(true);
    expect(Money.isNegative(makeMoney(usd, 0n))).toBe(false);
    expect(Money.hasSubUnits(makeMoney(usd, 1050n))).toBe(true);
    expect(Money.hasSubUnits(makeMoney(usd, 1000n))).toBe(false);
    expect(Money.hasSubUnits(makeMoney(jpy, 100n))).toBe(false);
    expect(Money.hasSubUnits(makeMoney(mga, 10n, 1))).toBe(false);
    expect(Money.hasSubUnits(makeMoney(mga, 11n, 1))).toBe(true);
    expect(Money.haveSameCurrency([makeMoney(usd, 1n), makeMoney(usd, 2n)])).toBe(true);
    expect(Money.haveSameCurrency([makeMoney(usd, 1n), makeMoney(eur, 2n)])).toBe(false);
  });

  it.effect("selects minimum and maximum after normalization", () =>
    Effect.gen(function* () {
      const low = makeMoney(usd, 500n, 2);
      const high = makeMoney(usd, 10000n, 3);
      const mid = makeMoney(usd, 750n, 2);
      const min = yield* Money.minimum([high, low, mid]);
      const max = yield* Money.maximum([high, low, mid]);
      expect(Money.toSnapshot(min)).toMatchObject({ amount: 5000n, scale: 3 });
      expect(Money.toSnapshot(max)).toMatchObject({ amount: 10000n, scale: 3 });

      const error = yield* Effect.flip(
        Money.minimum([makeMoney(asWideCurrency(usd), 1n), makeMoney(asWideCurrency(eur), 1n)]),
      );

      expect(error._tag).toBe("CurrencyMismatchError");
    }),
  );

  it("implements Equal, Hash, Order, Combiner, Pipeable, and Inspectable", () => {
    const a = makeMoney(usd, 1050n, 2);
    const b = makeMoney(usd, 10500n, 3);
    const c = makeMoney(usd, 2000n, 2);
    expect(Equal.equals(a, b)).toBe(true);
    expect(Hash.hash(a)).toBe(Hash.hash(b));
    expect(Equal.equals(a, c)).toBe(false);
    expect(Money.Order(a, b)).toBe(0);
    expect(Money.Order(a, c)).toBe(-1);
    const eurWide = makeMoney(asWideCurrency(eur), 1050n, 2);
    expect(Money.Order(makeMoney(asWideCurrency(usd), 1050n, 2), eurWide)).toBe(1);
    const combined = Money.Combiner.combine(a, c);
    expect(Money.toSnapshot(combined)).toMatchObject({ amount: 3050n, scale: 2 });
    const piped = pipe(a, Money.add(c), Effect.runSync);
    expect(Money.toSnapshot(piped)).toMatchObject({ amount: 3050n, scale: 2 });
    expect(a.toString()).toContain("Money(USD");
    expect(a.toJSON()).toEqual({
      _id: "recipt/Money",
      amount: "1050",
      currency: { code: "USD", base: "10", exponent: 2 },
      scale: 2,
    });
  });

  it.effect("decodes and encodes through Schema", () =>
    Effect.gen(function* () {
      const decoded = yield* Schema.decodeEffect(Money.Schema)({
        amount: 1050n,
        currency: { code: "USD", base: 10n, exponent: 2 },
        scale: 2,
      });

      const expected = makeMoney(usd, 1050n, 2);
      expect(Equal.equals(decoded, expected)).toBe(true);
      expect(Money.isMoney(decoded)).toBe(true);
      const encoded = yield* Schema.encodeEffect(Money.Schema)(expected);
      expect(encoded).toEqual({
        amount: 1050n,
        currency: { code: "USD", base: 10n, exponent: 2 },
        scale: 2,
      });

      const invalid = yield* Effect.exit(
        Schema.decodeEffect(Money.Schema)({
          amount: 1050n,
          currency: { code: "USD", base: 10n, exponent: 2 },
          scale: -1,
        }),
      );

      expect(Predicate.isTagged(invalid, "Failure")).toBe(true);
    }),
  );
});
