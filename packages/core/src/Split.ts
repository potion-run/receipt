// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact split arithmetic
import * as AllocateApi from "@recipt/money/Allocate";
import type { RemainderStrategy } from "@recipt/money/Allocate";
import type { InvalidRatiosError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import type * as Model from "./Model.ts";
import { toRational, type PercentInput } from "./Spec.ts";

export type SplitError = PricingError | InvalidRatiosError;

export type CheckState = Model.PricingState | Model.ReceiptSnapshot;

export interface LineShare {
  readonly lineId: string;
  readonly weight: PercentInput;
}

export interface SplitGroup {
  readonly id: string;
  readonly label?: string;
  readonly shares?: ReadonlyArray<LineShare>;
  readonly lineIds?: ReadonlyArray<string>;
}

interface NormalizedGroup {
  readonly id: string;
  readonly label: string;
  readonly shares: ReadonlyArray<LineShare>;
}

export class CheckSplit extends Schema.Class<CheckSplit, { readonly brand: unique symbol }>(
  "CheckSplit",
)({
  id: Schema.String,
  label: Schema.String,
  amount: Money.Schema,
  lineIds: Schema.Array(Schema.String),
}) {}

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

export const share = (lineId: string, weight: PercentInput = 1): LineShare => ({
  lineId,
  weight,
});

export const group = (
  id: string,
  lineIds: ReadonlyArray<string>,
  label: string = id,
): SplitGroup => ({
  id,
  label,
  shares: Array.map(lineIds, (lineId) => share(lineId, 1)),
});

export const groupWithShares = (
  id: string,
  shares: ReadonlyArray<LineShare>,
  label: string = id,
): SplitGroup => ({
  id,
  label,
  shares,
});

const normalizeGroup = (groupEntry: SplitGroup): NormalizedGroup => {
  const shares =
    groupEntry.shares ?? Array.map(groupEntry.lineIds ?? [], (lineId) => share(lineId, 1));

  return {
    id: groupEntry.id,
    label: groupEntry.label ?? groupEntry.id,
    shares,
  };
};

const parseWeight = (
  weight: PercentInput,
): Effect.Effect<Rational.Rational, InvalidPricingStateError> =>
  Effect.gen(function* () {
    if (Predicate.isNumber(weight) && !Number.isFinite(weight)) {
      return yield* invalid("weight", "Share weight must be finite");
    }

    if (Predicate.isString(weight) && Str.trim(weight).length === 0) {
      return yield* invalid("weight", "Share weight must not be empty");
    }

    const rational = toRational(weight);

    if (!Rational.isPositive(rational)) {
      return yield* invalid("weight", "Share weight must be positive");
    }

    return rational;
  });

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

  const scaled = Array.map(
    weights,
    (weight) => weight.numerator * (denominator / weight.denominator),
  );

  return Array.some(scaled, (weight) => weight > 0n) ? scaled : Array.map(weights, () => 1n);
};

export const sum = (
  splits: ReadonlyArray<CheckSplit>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    const first = splits[0];

    if (first === undefined) {
      return yield* invalid("splits", "Cannot sum an empty split list");
    }

    const zero = yield* Money.zero(first.amount.currency, first.amount.scale);

    return yield* Effect.reduce(
      splits,
      () => zero,
      (total, split) => Money.add(total, split.amount),
    );
  });

export const even = (
  state: CheckState,
  ways: number,
  prefix = "split",
  strategy: RemainderStrategy = "highest-value",
): Effect.Effect<ReadonlyArray<CheckSplit>, SplitError> =>
  Effect.gen(function* () {
    if (!Number.isSafeInteger(ways) || ways <= 0) {
      return yield* invalid("ways", "Split count must be a positive integer");
    }

    const masterTotal = yield* Ledger.grandTotal(state);
    const ratios = Array.makeBy(ways, () => 1n);
    const shares = yield* AllocateApi.allocate(masterTotal, ratios, strategy);

    return Array.map(shares, (amount, index) =>
      CheckSplit.make({
        id: `${prefix}-${index + 1}`,
        label: `${prefix} ${index + 1}`,
        amount,
        lineIds: [],
      }),
    );
  });

export const custom = (
  state: CheckState,
  amounts: Money.Money<string> | ReadonlyArray<Money.Money<string>>,
  prefix = "split",
  _strategy: RemainderStrategy = "highest-value",
): Effect.Effect<ReadonlyArray<CheckSplit>, SplitError> =>
  Effect.gen(function* () {
    const masterTotal = yield* Ledger.grandTotal(state);
    const zero = yield* Money.zero(masterTotal.currency, masterTotal.scale);
    const requestedAmounts = Money.isMoney(amounts) ? [amounts] : amounts;

    const normalized = yield* Effect.forEach(
      requestedAmounts,
      (amount) =>
        Effect.gen(function* () {
          const value = yield* Money.add(zero, amount);

          if (!Money.isPositive(value)) {
            return yield* invalid("amount", "Custom split amount must be positive");
          }

          return value;
        }),
      { concurrency: 1 },
    );

    const requestedTotal = yield* Effect.reduce(
      normalized,
      () => zero,
      (total, amount) => Money.add(total, amount),
    );

    const requested = Array.map(normalized, (amount, index) =>
      CheckSplit.make({
        id: `${prefix}-${index + 1}`,
        label: `${prefix} ${index + 1}`,
        amount,
        lineIds: [],
      }),
    );

    const exceeds = yield* Money.lessThan(masterTotal, requestedTotal);

    if (exceeds) {
      return yield* invalid("amounts", "Custom splits exceed the master total");
    }

    const remainder = yield* Money.subtract(masterTotal, requestedTotal);

    if (Money.isPositive(remainder)) {
      const index = requested.length;

      return [
        ...requested,
        CheckSplit.make({
          id: `${prefix}-${index + 1}`,
          label: "Remainder",
          amount: remainder,
          lineIds: [],
        }),
      ];
    }

    if (requested.length === 0) {
      return [
        CheckSplit.make({
          id: `${prefix}-1`,
          label: `${prefix} 1`,
          amount: masterTotal,
          lineIds: [],
        }),
      ];
    }

    return requested;
  });

const scaledGross = (
  currency: Model.PricingState["currency"],
  gross: Money.Money<string>,
  maxScale: number,
): bigint => Money.abs(gross).amount * currency.base ** BigInt(maxScale - gross.scale);

export const byItem = (
  state: CheckState,
  groups: ReadonlyArray<SplitGroup>,
  strategy: RemainderStrategy = "highest-value",
): Effect.Effect<ReadonlyArray<CheckSplit>, SplitError> =>
  Effect.gen(function* () {
    if (groups.length === 0) {
      return yield* invalid("groups", "At least one split group is required");
    }

    const normalizedGroups = Array.map(groups, normalizeGroup);

    const duplicateGroup = Array.findFirst(normalizedGroups, (candidate, index) =>
      Array.some(
        normalizedGroups,
        (other, otherIndex) => otherIndex !== index && other.id === candidate.id,
      ),
    );

    if (Option.isSome(duplicateGroup)) {
      return yield* invalid("groups", `Duplicate split group: ${duplicateGroup.value.id}`);
    }

    const emptyGroup = Array.findFirst(
      normalizedGroups,
      (groupEntry) => groupEntry.shares.length === 0,
    );

    if (Option.isSome(emptyGroup)) {
      return yield* invalid("shares", `Split group has no line shares: ${emptyGroup.value.id}`);
    }

    const allShares = Array.flatMap(normalizedGroups, (groupEntry) => groupEntry.shares);

    const unknownShare = Array.findFirst(allShares, (lineShare) =>
      Array.every(state.lines, (line) => line.id !== lineShare.lineId),
    );

    if (Option.isSome(unknownShare)) {
      return yield* invalid("lineId", `Unknown line: ${unknownShare.value.lineId}`);
    }

    const unassigned = Array.findFirst(state.lines, (line) =>
      Array.every(allShares, (lineShare) => lineShare.lineId !== line.id),
    );

    if (Option.isSome(unassigned)) {
      return yield* invalid("lines", `Unassigned line: ${unassigned.value.id}`);
    }

    const masterTotal = yield* Ledger.grandTotal(state);

    const grosses = yield* Effect.forEach(state.lines, (line) => Ledger.lineGross(line), {
      concurrency: 1,
    });

    const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

    const lineEntries = Array.map(state.lines, (line, index) => {
      const gross = grosses[index];

      return { line, gross };
    });

    const groupWeights = yield* Effect.forEach(
      normalizedGroups,
      (groupEntry) =>
        Effect.gen(function* () {
          const shareWeights = yield* Effect.forEach(
            groupEntry.shares,
            (lineShare) =>
              Effect.gen(function* () {
                const entry = Array.findFirst(
                  lineEntries,
                  (candidate) => candidate.line.id === lineShare.lineId,
                );

                if (Option.isNone(entry) || entry.value.gross === undefined) {
                  return yield* invalid("lineId", `Unknown line: ${lineShare.lineId}`);
                }

                const weight = yield* parseWeight(lineShare.weight);
                const gross = entry.value.gross;

                return Rational.multiply(
                  Rational.fromBigInt(scaledGross(state.currency, gross, maxScale)),
                  weight,
                );
              }),
            { concurrency: 1 },
          );

          return Rational.sumAll(shareWeights);
        }),
      { concurrency: 1 },
    );

    const ratios = integerWeights(groupWeights);
    const allocations = yield* AllocateApi.allocate(masterTotal, ratios, strategy);

    return yield* Effect.forEach(
      normalizedGroups,
      (groupEntry, index) =>
        Effect.gen(function* () {
          const amount = allocations[index];

          if (amount === undefined) {
            return yield* invalid("groups", `Missing allocation for group: ${groupEntry.id}`);
          }

          const lineIds = Array.dedupe(
            Array.map(groupEntry.shares, (lineShare) => lineShare.lineId),
          );

          return CheckSplit.make({
            id: groupEntry.id,
            label: groupEntry.label,
            amount,
            lineIds,
          });
        }),
      { concurrency: 1 },
    );
  });

export const bySeat = byItem;
