import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary and effect/Rational are the pinned property-testing and exact-rate APIs
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { pipe } from "effect/Function";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Allocate from "../../src/money/Allocate.ts";
import * as Convert from "../../src/money/Convert.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { JPY } from "../../src/money/currencies/JPY.ts";
import { KWD } from "../../src/money/currencies/KWD.ts";
import { MGA } from "../../src/money/currencies/MGA.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Currency from "../../src/money/Currency.ts";
import type { CurrencyMismatchError } from "../../src/money/Error.ts";
import * as Package from "../../src/money/index.ts";
import * as Money from "../../src/money/Money.ts";
import * as Rounding from "../../src/money/Rounding.ts";

const currencies: ReadonlyArray<Currency.Currency<string>> = [USD, EUR, JPY, KWD, MGA];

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

const makeMoney = (
  currency: Currency.Currency<string>,
  amount: bigint,
  scale: number,
): Money.Money<string> => Effect.runSync(Money.make(currency, amount, scale));

const moneyArb: Arbitrary.Arbitrary<Money.Money<string>> = Arbitrary.map(
  Arbitrary.all([currencyArb, amountArb, scaleArb]),
  ([currency, amount, scale]) => makeMoney(currency, amount, scale),
);

const moneyPairArb = Arbitrary.flatMap(currencyArb, (currency) =>
  Arbitrary.map(
    Arbitrary.all([amountArb, scaleArb, amountArb, scaleArb]),
    ([leftAmount, leftScale, rightAmount, rightScale]) =>
      [
        makeMoney(currency, leftAmount, leftScale),
        makeMoney(currency, rightAmount, rightScale),
      ] as const,
  ),
);

const moneyTripleArb = Arbitrary.flatMap(currencyArb, (currency) =>
  Arbitrary.map(
    Arbitrary.all([amountArb, scaleArb, amountArb, scaleArb, amountArb, scaleArb]),
    ([firstAmount, firstScale, secondAmount, secondScale, thirdAmount, thirdScale]) =>
      [
        makeMoney(currency, firstAmount, firstScale),
        makeMoney(currency, secondAmount, secondScale),
        makeMoney(currency, thirdAmount, thirdScale),
      ] as const,
  ),
);

const ratioWeightArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 100n })),
);

const ratioScaleArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
);

const ratioArb: Arbitrary.Arbitrary<Allocate.Ratio> = Arbitrary.map(
  Arbitrary.all([Arbitrary.schema(Schema.Boolean), ratioWeightArb, ratioScaleArb]),
  ([scaled, amount, scale]) => (scaled ? { amount, scale } : amount),
);

const ratiosArb: Arbitrary.Arbitrary<ReadonlyArray<Allocate.Ratio>> = Arbitrary.filter(
  Arbitrary.array(ratioArb, { minLength: 1, maxLength: 4 }),
  (ratios) =>
    Array.some(ratios, (ratio) => (Predicate.isBigInt(ratio) ? ratio : ratio.amount) > 0n),
);

const strategies: ReadonlyArray<Allocate.RemainderStrategy> = [
  "first",
  "last",
  "largest-remainder",
  "highest-value",
];

const sumMoney = (
  moneys: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const [first, ...rest] = moneys;

    if (first === undefined) {
      return yield* Effect.die("Cannot sum an empty allocation");
    }

    return yield* Effect.reduce(
      rest,
      () => first,
      (total, money) => Money.add(total, money),
    );
  });

describe("Money property invariants", () => {
  it.effect.prop(
    "add(a, zero) equals a",
    { money: moneyArb },
    ({ money }) =>
      Effect.gen(function* () {
        const zero = yield* Money.zero(money.currency);
        const total = yield* Money.add(money, zero);

        return Equal.equals(total, money);
      }),
    { arbitrary: { runs: 40, seed: "recipt-money" } },
  );

  it.effect.prop(
    "addition is commutative",
    { value: moneyPairArb },
    ({ value: [left, right] }) =>
      Effect.gen(function* () {
        const sumLeft = yield* Money.add(left, right);
        const sumRight = yield* Money.add(right, left);

        return Equal.equals(sumLeft, sumRight);
      }),
    { arbitrary: { runs: 40, seed: "recipt-money" } },
  );

  it.effect.prop(
    "addition is associative",
    { value: moneyTripleArb },
    ({ value: [first, second, third] }) =>
      Effect.gen(function* () {
        const leftInner = yield* Money.add(first, second);
        const left = yield* Money.add(leftInner, third);
        const rightInner = yield* Money.add(second, third);
        const right = yield* Money.add(first, rightInner);

        return Equal.equals(left, right);
      }),
    { arbitrary: { runs: 40, seed: "recipt-money" } },
  );

  it.effect.prop(
    "subtract(add(a, b), b) equals a",
    { value: moneyPairArb },
    ({ value: [left, right] }) =>
      Effect.gen(function* () {
        const sum = yield* Money.add(left, right);
        const difference = yield* Money.subtract(sum, right);

        return Equal.equals(difference, left);
      }),
    { arbitrary: { runs: 40, seed: "recipt-money" } },
  );

  it.effect.prop(
    "allocation sums back to the original money for every strategy and sign",
    { value: Arbitrary.all([moneyArb, ratiosArb]) },
    ({ value: [money, ratios] }) =>
      Effect.gen(function* () {
        const candidates = [money, Money.negate(money)] as const;

        const checks = yield* Effect.forEach(
          candidates,
          (candidate) =>
            Effect.forEach(
              strategies,
              (strategy) =>
                Effect.gen(function* () {
                  const shares = yield* Allocate.allocate(candidate, ratios, strategy);
                  const total = yield* sumMoney(shares);

                  return Equal.equals(total, candidate);
                }),
              { concurrency: 1 },
            ),
          { concurrency: 1 },
        );

        return Array.every(checks, (entry) => Array.every(entry, (same) => same));
      }),
    { arbitrary: { runs: 40, seed: "recipt-money" } },
  );

  it.effect.prop(
    "Schema encode and decode round-trip preserves equality",
    { money: moneyArb },
    ({ money }) =>
      Effect.gen(function* () {
        const encoded = yield* Schema.encodeEffect(Money.Schema)(money);
        const decoded = yield* Schema.decodeEffect(Money.Schema)(encoded);

        return Equal.equals(decoded, money);
      }),
    { arbitrary: { runs: 40, seed: "recipt-money" } },
  );

  it.prop(
    "trimScale preserves monetary equivalence",
    { money: moneyArb },
    ({ money }) => Equal.equals(Money.trimScale(money), money),
    { arbitrary: { runs: 40, seed: "recipt-money" } },
  );
});

describe("allocate strategies", () => {
  const makeUsd = (amount: bigint) => makeMoney(USD, amount, 2);

  const amounts = (shares: ReadonlyArray<Money.Money<string>>) =>
    Array.map(shares, (share) => share.amount);

  it.effect("assigns remainder according to each strategy", () =>
    Effect.gen(function* () {
      const money = makeUsd(10n);
      const ratios = [1n, 2n, 3n];
      const allocated1 = yield* Allocate.allocate(money, ratios, "highest-value");
      expect(amounts(allocated1)).toEqual([1n, 3n, 6n]);
      const allocated2 = yield* Allocate.allocate(money, ratios, "largest-remainder");
      expect(amounts(allocated2)).toEqual([2n, 3n, 5n]);
      const allocated3 = yield* Allocate.allocate(money, ratios, "first");
      expect(amounts(allocated3)).toEqual([2n, 3n, 5n]);
      const allocated4 = yield* Allocate.allocate(money, ratios, "last");
      expect(amounts(allocated4)).toEqual([1n, 3n, 6n]);
    }),
  );

  it.effect("distributes multiple remainder units in order for first and last", () =>
    Effect.gen(function* () {
      const money = makeUsd(1001n);
      const ratios = [1n, 1n, 1n];
      const allocated5 = yield* Allocate.allocate(money, ratios, "first");
      expect(amounts(allocated5)).toEqual([334n, 334n, 333n]);
      const allocated6 = yield* Allocate.allocate(money, ratios, "last");
      expect(amounts(allocated6)).toEqual([333n, 334n, 334n]);
      const allocated7 = yield* Allocate.allocate(money, ratios, "largest-remainder");
      expect(amounts(allocated7)).toEqual([334n, 334n, 333n]);
    }),
  );

  it.effect("supports scaled ratios and non-decimal currency bases", () =>
    Effect.gen(function* () {
      const usdMoney = makeUsd(100n);

      const usdShares = yield* Allocate.allocate(usdMoney, [
        { amount: 505n, scale: 1 },
        { amount: 495n, scale: 1 },
      ]);

      expect(
        Array.map(usdShares, (share) => ({
          amount: share.amount,
          scale: share.scale,
        })),
      ).toEqual([
        { amount: 505n, scale: 3 },
        { amount: 495n, scale: 3 },
      ]);

      const mgaMoney = makeMoney(MGA, 5n, 1);

      const mgaShares = yield* Allocate.allocate(mgaMoney, [
        { amount: 505n, scale: 1 },
        { amount: 495n, scale: 1 },
      ]);

      expect(
        Array.map(mgaShares, (share) => ({
          amount: share.amount,
          scale: share.scale,
        })),
      ).toEqual([
        { amount: 13n, scale: 2 },
        { amount: 12n, scale: 2 },
      ]);
    }),
  );

  it.effect("ignores zero ratios, supports negative amounts, and pipes data-last", () =>
    Effect.gen(function* () {
      const money = makeUsd(1003n);
      const positive = yield* Allocate.allocate(money, [0n, 50n, 50n]);
      expect(amounts(positive)).toEqual([0n, 502n, 501n]);

      const negative = yield* pipe(money, Allocate.allocate([0n, 50n, 50n], "first"));
      expect(amounts(negative)).toEqual([0n, 502n, 501n]);

      const negated = Money.negate(money);
      const allocated8 = yield* Allocate.allocate(negated, [50n, 50n]);
      expect(amounts(allocated8)).toEqual([-502n, -501n]);
      const negativeSum = yield* sumMoney(negative);

      expect(negativeSum.amount).toBe(1003n);
    }),
  );

  it("rejects empty, negative, all-zero, and invalid-scale ratios", () => {
    const money = makeUsd(100n);
    const empty = Allocate.allocate(money, []).pipe(Effect.flip, Effect.runSync);
    const negative = Allocate.allocate(money, [-1n, 2n]).pipe(Effect.flip, Effect.runSync);
    const allZero = Allocate.allocate(money, [0n, 0n]).pipe(Effect.flip, Effect.runSync);

    const invalidScale = Allocate.allocate(money, [{ amount: 1n, scale: -1 }]).pipe(
      Effect.flip,
      Effect.runSync,
    );

    expect(empty._tag).toBe("InvalidRatiosError");
    expect(empty.ratios).toEqual([]);
    expect(negative._tag).toBe("InvalidRatiosError");
    expect(allZero._tag).toBe("InvalidRatiosError");
    expect(invalidScale._tag).toBe("InvalidRatiosError");
  });
});

describe("convert", () => {
  const rate = Rational.makeUnsafe(89n, 100n);

  it.effect("converts using exact Rational rates at the target currency exponent", () =>
    Effect.gen(function* () {
      const money = makeMoney(USD, 500n, 2);
      const converted = yield* Convert.convert(money, EUR, rate);
      expect(Equal.equals(converted.currency, EUR)).toBe(true);
      expect(converted.amount).toBe(445n);
      expect(converted.scale).toBe(2);

      const piped = yield* pipe(money, Convert.convert(EUR, rate));
      expect(Equal.equals(piped, converted)).toBe(true);

      const kwd = yield* Convert.convert(
        makeMoney(USD, 1050n, 2),
        KWD,
        Rational.makeUnsafe(3n, 10n),
      );

      expect(kwd.amount).toBe(3150n);
      expect(kwd.scale).toBe(3);
    }),
  );

  it.effect("preserves sign and rounds with explicit or ambient policy", () =>
    Effect.gen(function* () {
      const negative = yield* Convert.convert(makeMoney(USD, -500n, 2), EUR, rate);
      expect(negative.amount).toBe(-445n);

      const cent = makeMoney(USD, 1n, 2);
      const yenRate = Rational.makeUnsafe(250n, 1n);
      const halfEven = yield* Convert.convert(cent, JPY, yenRate);
      const halfCeil = yield* Convert.convert(cent, JPY, yenRate, "half-ceil");

      const ambient = yield* Effect.provideService(
        Convert.convert(cent, JPY, yenRate),
        Rounding.RoundingPolicy,
        "half-ceil",
      );

      expect(halfEven.amount).toBe(2n);
      expect(halfEven.scale).toBe(0);
      expect(halfCeil.amount).toBe(3n);
      expect(ambient.amount).toBe(3n);
    }),
  );

  it("rejects an invalid target currency exponent", () => {
    const invalidCurrency = Currency.make("BAD", 10n, -1);

    const error = Convert.convert(
      makeMoney(USD, 100n, 2),
      invalidCurrency,
      Rational.makeUnsafe(1n, 1n),
    ).pipe(Effect.flip, Effect.runSync);

    expect(error._tag).toBe("InvalidScaleError");
    expect(error.scale).toBe(-1);
  });
});

describe("package index", () => {
  it("exposes the money modules through the root barrel", () => {
    expect(Package.Money.add).toBe(Money.add);
    expect(Package.Allocate.allocate).toBe(Allocate.allocate);
    expect(Package.Convert.convert).toBe(Convert.convert);
    expect(Package.Currency.make).toBeDefined();
    expect(Package.Error.InvalidRatiosError).toBeDefined();
    expect(Package.Rounding.RoundingPolicy).toBe(Rounding.RoundingPolicy);
  });
});
