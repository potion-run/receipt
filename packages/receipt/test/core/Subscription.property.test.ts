import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Subscription from "../../src/Subscription.ts";
import * as Count from "../../src/units/Count.ts";
import * as Duration from "../../src/units/Duration.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 40,
      seed: "recipt-subscription",
    }),
  );

  expect(result._tag).toBe("Passed");
};

interface ProrationCase {
  readonly previousAmount: bigint;
  readonly nextAmount: bigint;
  readonly periodMinutes: number;
}

const amountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 100000n })),
);

const periodMinutesArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 720 })),
);

const prorationCaseArb: Arbitrary.Arbitrary<ProrationCase> = Arbitrary.map(
  Arbitrary.all([amountArb, amountArb, periodMinutesArb]),
  ([previousAmount, nextAmount, periodMinutes]) => ({
    previousAmount,
    nextAmount,
    periodMinutes,
  }),
);

interface GraduatedCase {
  readonly firstAmount: bigint;
  readonly secondAmount: bigint;
  readonly thirdAmount: bigint;
  readonly lowerUsage: number;
  readonly delta: number;
}

const usageArb = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })));

const deltaArb = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 })));

const graduatedCaseArb: Arbitrary.Arbitrary<GraduatedCase> = Arbitrary.map(
  Arbitrary.all([amountArb, amountArb, amountArb, usageArb, deltaArb]),
  ([firstAmount, secondAmount, thirdAmount, lowerUsage, delta]) => ({
    firstAmount,
    secondAmount,
    thirdAmount,
    lowerUsage,
    delta,
  }),
);

const graduatedTiers = (value: GraduatedCase): ReadonlyArray<Subscription.UsageTier> => [
  Subscription.UsageTier.make({
    upTo: Count.each(10),
    unitPrice: makeMoney(value.firstAmount),
  }),
  Subscription.UsageTier.make({
    upTo: Count.each(50),
    unitPrice: makeMoney(value.secondAmount),
  }),
  Subscription.UsageTier.make({
    unitPrice: makeMoney(value.thirdAmount),
  }),
];

describe("Subscription proration", () => {
  it("charges the full period price when the entire cycle is used", () => {
    runProperty(prorationCaseArb, (value) =>
      Effect.gen(function* () {
        const previousPrice = makeMoney(value.previousAmount);
        const nextPrice = makeMoney(value.nextAmount);
        const period = Duration.minutes(value.periodMinutes);

        const result = yield* Subscription.prorate(
          Subscription.ProrationInput.make({
            previousPrice,
            nextPrice,
            period,
            used: period,
          }),
        );

        return (
          Money.equal(result.charge, nextPrice) &&
          Money.equal(result.netAmount, nextPrice) &&
          Money.isZero(result.credit) &&
          result.creditNote === undefined
        );
      }),
    );
  });

  it("yields zero charge and full credit at zero usage", () => {
    runProperty(prorationCaseArb, (value) =>
      Effect.gen(function* () {
        const previousPrice = makeMoney(value.previousAmount);
        const nextPrice = makeMoney(value.nextAmount);
        const period = Duration.minutes(value.periodMinutes);

        const result = yield* Subscription.prorate(
          Subscription.ProrationInput.make({
            previousPrice,
            nextPrice,
            period,
            used: Duration.minutes(0),
          }),
        );

        const creditNote = result.creditNote;

        return (
          Money.isZero(result.charge) &&
          Money.equal(result.credit, previousPrice) &&
          Money.equal(result.netAmount, Money.negate(previousPrice)) &&
          (value.previousAmount === 0n
            ? result.creditNote === undefined
            : creditNote !== undefined && Money.equal(creditNote.amount, previousPrice))
        );
      }),
    );
  });

  it("prorates mid-cycle upgrades and issues a credit note for downgrades", () => {
    const period = Duration.days(30);

    const upgrade = Effect.runSync(
      Subscription.prorate(
        Subscription.ProrationInput.make({
          previousPrice: makeMoney(3000n),
          nextPrice: makeMoney(6000n),
          period,
          used: Duration.days(10),
        }),
      ),
    );

    const downgrade = Effect.runSync(
      Subscription.prorate(
        Subscription.ProrationInput.make({
          previousPrice: makeMoney(6000n),
          nextPrice: makeMoney(3000n),
          period,
          used: Duration.days(10),
        }),
      ),
    );

    expect(upgrade.credit.amount).toBe(2000n);
    expect(upgrade.charge.amount).toBe(2000n);
    expect(upgrade.netAmount.amount).toBe(0n);
    expect(downgrade.credit.amount).toBe(4000n);
    expect(downgrade.charge.amount).toBe(1000n);
    expect(downgrade.netAmount.amount).toBe(-3000n);
    expect(downgrade.creditNote?.amount.amount).toBe(4000n);
  });

  it("rejects invalid durations and negative prices", () => {
    const period = Duration.hours(1);

    const exceeds = Effect.runSync(
      Subscription.prorate(
        Subscription.ProrationInput.make({
          previousPrice: makeMoney(1000n),
          nextPrice: makeMoney(2000n),
          period,
          used: Duration.hours(2),
        }),
      ).pipe(Effect.flip),
    );

    const negativePrice = Effect.runSync(
      Subscription.prorate(
        Subscription.ProrationInput.make({
          previousPrice: makeMoney(-1n),
          nextPrice: makeMoney(2000n),
          period,
          used: Duration.minutes(30),
        }),
      ).pipe(Effect.flip),
    );

    const wrongDimension = Effect.runSync(
      Subscription.prorate(
        Subscription.ProrationInput.make({
          previousPrice: makeMoney(1000n),
          nextPrice: makeMoney(2000n),
          period: Count.each(1),
          used: Duration.minutes(30),
        }),
      ).pipe(Effect.flip),
    );

    expect(exceeds._tag).toBe("InvalidPricingStateError");
    expect(negativePrice._tag).toBe("InvalidPricingStateError");
    expect(wrongDimension._tag).toBe("InvalidPricingStateError");
  });
});

describe("Subscription usage tiers", () => {
  it("keeps graduated usage pricing monotonically non-decreasing", () => {
    runProperty(graduatedCaseArb, (value) =>
      Effect.gen(function* () {
        const tiers = graduatedTiers(value);
        const lowerUsage = Count.each(value.lowerUsage);
        const higherUsage = Count.each(value.lowerUsage + value.delta);
        const lowerCharge = yield* Subscription.evaluateUsageTiers(lowerUsage, tiers, "graduated");

        const higherCharge = yield* Subscription.evaluateUsageTiers(
          higherUsage,
          tiers,
          "graduated",
        );

        return yield* Money.lessThanOrEqual(lowerCharge, higherCharge);
      }),
    );
  });

  it("evaluates graduated, volume, and stairstep models", () => {
    const tiers: ReadonlyArray<Subscription.UsageTier> = [
      Subscription.UsageTier.make({
        upTo: Count.each(10),
        unitPrice: makeMoney(100n),
        flatPrice: makeMoney(1000n),
      }),
      Subscription.UsageTier.make({
        upTo: Count.each(50),
        unitPrice: makeMoney(80n),
        flatPrice: makeMoney(2500n),
      }),
      Subscription.UsageTier.make({
        unitPrice: makeMoney(50n),
        flatPrice: makeMoney(5000n),
      }),
    ];

    const graduated = Effect.runSync(
      Subscription.evaluateUsageTiers(Count.each(20), tiers, "graduated"),
    );

    const volume = Effect.runSync(Subscription.evaluateUsageTiers(Count.each(20), tiers, "volume"));

    const stairstep = Effect.runSync(
      Subscription.evaluateUsageTiers(Count.each(20), tiers, "stairstep"),
    );

    const zeroUsage = Effect.runSync(
      Subscription.evaluateUsageTiers(Count.each(0), tiers, "stairstep"),
    );

    expect(graduated.amount).toBe(1800n);
    expect(volume.amount).toBe(1600n);
    expect(stairstep.amount).toBe(2500n);
    expect(zeroUsage.amount).toBe(0n);
  });

  it("rejects invalid tier definitions and uncovered usage", () => {
    const unsorted = Effect.runSync(
      Subscription.evaluateUsageTiers(
        Count.each(5),
        [
          Subscription.UsageTier.make({ upTo: Count.each(10), unitPrice: makeMoney(100n) }),
          Subscription.UsageTier.make({ upTo: Count.each(5), unitPrice: makeMoney(80n) }),
          Subscription.UsageTier.make({ unitPrice: makeMoney(50n) }),
        ],
        "graduated",
      ).pipe(Effect.flip),
    );

    const missingPrice = Effect.runSync(
      Subscription.evaluateUsageTiers(
        Count.each(5),
        [Subscription.UsageTier.make({ upTo: Count.each(10) })],
        "graduated",
      ).pipe(Effect.flip),
    );

    const uncovered = Effect.runSync(
      Subscription.evaluateUsageTiers(
        Count.each(11),
        [Subscription.UsageTier.make({ upTo: Count.each(10), unitPrice: makeMoney(100n) })],
        "volume",
      ).pipe(Effect.flip),
    );

    expect(unsorted._tag).toBe("InvalidPricingStateError");
    expect(missingPrice._tag).toBe("InvalidPricingStateError");
    expect(uncovered._tag).toBe("InvalidPricingStateError");
  });
});
