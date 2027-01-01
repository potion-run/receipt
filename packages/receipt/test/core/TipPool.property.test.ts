import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import type { RemainderStrategy } from "../../src/money/Allocate.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { CurrencyMismatchError } from "../../src/money/Error.ts";
import * as Money from "../../src/money/Money.ts";
import * as TipPool from "../../src/TipPool.ts";
import * as Duration from "../../src/units/Duration.ts";
import * as Quantity from "../../src/units/Quantity.ts";

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const strategies: ReadonlyArray<RemainderStrategy> = [
  "first",
  "last",
  "largest-remainder",
  "highest-value",
];

const roles: ReadonlyArray<string> = ["server", "bartender", "busser", "host"];

const minuteChoices: ReadonlyArray<number> = [0, 0, 15, 30, 45, 60, 90, 120, 240];

const weightChoices: ReadonlyArray<number> = [0, 0.5, 1, 1.25, 1.5, 2];

const indexArb = (length: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: length - 1 })));

const staffIdArb = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }))),
  (value) => `staff-${value}`,
);

const roleArb = Arbitrary.map(indexArb(roles.length), (index) => roles[index] ?? "server");

const minutesArb = Arbitrary.map(
  indexArb(minuteChoices.length),
  (index) => minuteChoices[index] ?? 0,
);

const weightArb = Arbitrary.map(
  indexArb(weightChoices.length),
  (index) => weightChoices[index] ?? 0,
);

const strategyArb = Arbitrary.map(
  indexArb(strategies.length),
  (index) => strategies[index] ?? "highest-value",
);

const participantArb: Arbitrary.Arbitrary<TipPool.PoolParticipant> = Arbitrary.map(
  Arbitrary.all([staffIdArb, roleArb, minutesArb, weightArb]),
  ([staffId, role, minutes, weight]) => ({
    staffId,
    role,
    hoursWorked: Duration.minutes(minutes),
    weight,
  }),
);

interface PoolCase {
  readonly total: bigint;
  readonly participants: ReadonlyArray<TipPool.PoolParticipant>;
  readonly strategy: RemainderStrategy;
}

const hasActiveWeight = (participants: ReadonlyArray<TipPool.PoolParticipant>): boolean =>
  Array.some(
    participants,
    (participant) => Quantity.isPositive(participant.hoursWorked) && participant.weight > 0,
  );

const totalArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 100000n })),
);

const rawCaseArb: Arbitrary.Arbitrary<PoolCase> = Arbitrary.map(
  Arbitrary.all([
    totalArb,
    Arbitrary.array(participantArb, { minLength: 1, maxLength: 4 }),
    strategyArb,
  ]),
  ([total, participants, strategy]) => ({ total, participants, strategy }),
);

const poolCaseArb = Arbitrary.filter(rawCaseArb, (value) => hasActiveWeight(value.participants));

const zeroHourCaseArb = Arbitrary.filter(
  poolCaseArb,
  (value) =>
    Array.some(value.participants, (participant) => Quantity.isZero(participant.hoursWorked)) &&
    Array.some(
      value.participants,
      (participant) => Quantity.isPositive(participant.hoursWorked) && participant.weight > 0,
    ),
);

const sumPayouts = (
  payouts: ReadonlyArray<TipPool.TipPayout>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> =>
  Effect.reduce(
    payouts,
    () => money(0n),
    (total, payout) => Money.add(total, payout.amount),
  );

describe("TipPool distribution", () => {
  it.effect.prop(
    "sums payouts back to totalTips for every remainder strategy",
    { value: poolCaseArb },
    ({ value }) =>
      Effect.gen(function* () {
        const total = money(value.total);
        const payouts = yield* TipPool.distribute(total, value.participants, value.strategy);
        const sum = yield* sumPayouts(payouts);

        return Money.equal(sum, total) && payouts.length === value.participants.length;
      }),
    { arbitrary: { runs: 40, seed: "recipt-tip-pool" } },
  );

  it.effect.prop(
    "always pays zero to zero-hour participants",
    { value: zeroHourCaseArb },
    ({ value }) =>
      Effect.gen(function* () {
        const payouts = yield* TipPool.distribute(
          money(value.total),
          value.participants,
          value.strategy,
        );

        return Array.every(value.participants, (participant, index) => {
          const payout = payouts[index];

          if (payout === undefined) {
            return false;
          }

          return (
            !Quantity.isZero(participant.hoursWorked) ||
            (Money.isZero(payout.amount) && payout.staffId === participant.staffId)
          );
        });
      }),
    { arbitrary: { runs: 40, seed: "recipt-tip-pool" } },
  );
});

describe("TipPool exact rational weights", () => {
  it.effect("allocates by exact hours and role weight products", () =>
    Effect.gen(function* () {
      const participants: ReadonlyArray<TipPool.PoolParticipant> = [
        {
          staffId: "alice",
          role: "server",
          hoursWorked: Duration.minutes(20),
          weight: 1,
        },
        {
          staffId: "bob",
          role: "bartender",
          hoursWorked: Duration.hours(1),
          weight: 1,
        },
      ];

      const payouts = yield* TipPool.distribute(money(1000n), participants);
      const sum = yield* sumPayouts(payouts);

      expect(Array.map(payouts, (payout) => payout.amount.amount)).toEqual([250n, 750n]);
      expect(Money.equal(sum, money(1000n))).toBe(true);
    }),
  );

  it.effect("balances hours worked against role weights", () =>
    Effect.gen(function* () {
      const participants: ReadonlyArray<TipPool.PoolParticipant> = [
        {
          staffId: "alice",
          role: "server",
          hoursWorked: Duration.hours(1),
          weight: 2,
        },
        {
          staffId: "bob",
          role: "support",
          hoursWorked: Duration.hours(2),
          weight: 1,
        },
      ];

      const payouts = yield* TipPool.distribute(money(1001n), participants, "highest-value");

      expect(Array.map(payouts, (payout) => payout.amount.amount)).toEqual([501n, 500n]);
      const payoutTotal = yield* sumPayouts(payouts);

      expect(Money.equal(payoutTotal, money(1001n))).toBe(true);
    }),
  );

  it.effect("pays zero-hour participants zero while distributing the remainder", () =>
    Effect.gen(function* () {
      const participants: ReadonlyArray<TipPool.PoolParticipant> = [
        {
          staffId: "alice",
          role: "server",
          hoursWorked: Duration.hours(3),
          weight: 1,
        },
        {
          staffId: "zero",
          role: "host",
          hoursWorked: Duration.hours(0),
          weight: 10,
        },
      ];

      const payouts = yield* TipPool.distribute(money(999n), participants, "last");

      expect(payouts[0]?.amount.amount).toBe(999n);
      expect(payouts[1]?.amount.amount).toBe(0n);
    }),
  );

  it.effect("rejects empty pools and invalid participant weights", () =>
    Effect.gen(function* () {
      const empty = yield* TipPool.distribute(money(500n), []).pipe(Effect.flip);

      const negativeWeight = yield* TipPool.distribute(money(500n), [
        {
          staffId: "alice",
          role: "server",
          hoursWorked: Duration.hours(1),
          weight: -1,
        },
      ]).pipe(Effect.flip);

      const negativeHours = yield* TipPool.distribute(money(500n), [
        {
          staffId: "alice",
          role: "server",
          hoursWorked: Duration.hours(-1),
          weight: 1,
        },
      ]).pipe(Effect.flip);

      expect(empty._tag).toBe("InvalidPricingStateError");
      expect(negativeWeight._tag).toBe("InvalidPricingStateError");
      expect(negativeHours._tag).toBe("InvalidPricingStateError");
    }),
  );

  it.effect("returns zero payouts when total tips and all weights are zero", () =>
    Effect.gen(function* () {
      const participants: ReadonlyArray<TipPool.PoolParticipant> = [
        {
          staffId: "alice",
          role: "server",
          hoursWorked: Duration.hours(0),
          weight: 1,
        },
      ];

      const payouts = yield* TipPool.distribute(money(0n), participants);

      expect(payouts[0]?.amount.amount).toBe(0n);
    }),
  );
});
