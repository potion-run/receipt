// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact tip pool arithmetic
import * as AllocateApi from "@recipt/money/Allocate";
import type { RemainderStrategy } from "@recipt/money/Allocate";
import type { InvalidRatiosError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Duration from "@recipt/units/Duration";
import * as Quantity from "@recipt/units/Quantity";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import { toRational } from "./Spec.ts";

export interface PoolParticipant {
  readonly staffId: string;
  readonly role: string;
  readonly hoursWorked: Quantity.Quantity<"Duration">;
  readonly weight: number;
}

export class TipPayout extends Schema.Class<TipPayout, { readonly brand: unique symbol }>(
  "TipPayout",
)({
  staffId: Schema.String,
  role: Schema.String,
  hoursWorked: Quantity.Schema,
  weight: Schema.Finite,
  amount: Money.Schema,
}) {}

export type TipPoolError = PricingError | InvalidRatiosError;

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const gcd = (left: bigint, right: bigint): bigint => {
  let currentLeft = left < 0n ? -left : left;
  let currentRight = right < 0n ? -right : right;

  while (currentRight !== 0n) {
    const remainder = currentLeft % currentRight;
    currentLeft = currentRight;
    currentRight = remainder;
  }

  return currentLeft;
};

const lcm = (left: bigint, right: bigint): bigint =>
  left === 0n || right === 0n ? 0n : (left / gcd(left, right)) * right;

const integerWeights = (weights: ReadonlyArray<Rational.Rational>): ReadonlyArray<bigint> => {
  const denominator = Array.reduce(weights, 1n, (total, weight) => lcm(total, weight.denominator));

  return Array.map(weights, (weight) => weight.numerator * (denominator / weight.denominator));
};

const participantWeight = (
  participant: PoolParticipant,
): Effect.Effect<Rational.Rational, InvalidPricingStateError> =>
  Effect.gen(function* () {
    if (participant.hoursWorked.dimension !== "Duration") {
      return yield* invalid("hoursWorked", "Expected Duration quantity");
    }

    if (!Number.isFinite(participant.weight) || participant.weight < 0) {
      return yield* invalid("weight", "Weight must be a finite non-negative number");
    }

    const hours = Duration.inHours(participant.hoursWorked);

    if (Rational.isNegative(hours)) {
      return yield* invalid("hoursWorked", "Hours worked must be non-negative");
    }

    return Rational.multiply(hours, toRational(participant.weight));
  });

export const distribute = (
  totalTips: Money.Money<string>,
  participants: ReadonlyArray<PoolParticipant>,
  remainderStrategy?: RemainderStrategy,
): Effect.Effect<ReadonlyArray<TipPayout>, TipPoolError> =>
  Effect.gen(function* () {
    if (participants.length === 0) {
      return yield* invalid("participants", "Tip pool requires at least one participant");
    }

    const weights = yield* Effect.forEach(participants, participantWeight, { concurrency: 1 });
    const hasActiveWeight = Array.some(weights, (weight) => Rational.isPositive(weight));

    if (!hasActiveWeight) {
      if (Money.isZero(totalTips)) {
        const zero = yield* Money.zero(totalTips.currency, totalTips.scale);

        return Array.map(participants, (participant) =>
          TipPayout.make({
            staffId: participant.staffId,
            role: participant.role,
            hoursWorked: participant.hoursWorked,
            weight: participant.weight,
            amount: zero,
          }),
        );
      }

      return yield* invalid("participants", "Tip pool requires positive hours and weight");
    }

    const shares = yield* AllocateApi.allocate(
      totalTips,
      integerWeights(weights),
      remainderStrategy ?? "highest-value",
    );

    return yield* Effect.forEach(
      participants,
      (participant, index) =>
        Effect.gen(function* () {
          const share = shares[index];

          if (share === undefined) {
            return yield* invalid("participants", "Missing tip payout share");
          }

          return TipPayout.make({
            staffId: participant.staffId,
            role: participant.role,
            hoursWorked: participant.hoursWorked,
            weight: participant.weight,
            amount: share,
          });
        }),
      { concurrency: 1 },
    );
  });
