import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import { InvalidRatiosError } from "./Error.ts";
import * as Money from "./Money.ts";

export interface ScaledRatio {
  readonly amount: bigint;
  readonly scale: number;
}

export type Ratio = bigint | ScaledRatio;

export type RemainderStrategy = "first" | "last" | "largest-remainder" | "highest-value";

interface NormalizedRatios {
  readonly maxScale: number;
  readonly total: bigint;
  readonly weights: ReadonlyArray<bigint>;
}

const ratioAmount = (ratio: Ratio): bigint => (Predicate.isBigInt(ratio) ? ratio : ratio.amount);

const ratioScale = (ratio: Ratio): number => (Predicate.isBigInt(ratio) ? 0 : ratio.scale);

const isValidScale = (scale: number): boolean => Number.isSafeInteger(scale) && scale >= 0;

const invalidRatios = (ratios: ReadonlyArray<Ratio>): InvalidRatiosError =>
  InvalidRatiosError.make({
    ratios: Array.map(ratios, (ratio) => Number(ratioAmount(ratio))),
  });

const normalizeRatios = (
  ratios: ReadonlyArray<Ratio>,
): Effect.Effect<NormalizedRatios, InvalidRatiosError> =>
  Effect.gen(function* () {
    if (ratios.length === 0) {
      return yield* invalidRatios(ratios);
    }

    let maxScale = 0;
    let scalesValid = true;

    for (const ratio of ratios) {
      const scale = ratioScale(ratio);

      if (!isValidScale(scale)) {
        scalesValid = false;
      } else if (scale > maxScale) {
        maxScale = scale;
      }
    }

    if (!scalesValid) {
      return yield* invalidRatios(ratios);
    }

    const weights: Array<bigint> = [];
    let total = 0n;
    let amountsValid = true;

    for (const ratio of ratios) {
      const scale = ratioScale(ratio);
      const weight = ratioAmount(ratio) * 10n ** BigInt(maxScale - scale);

      if (weight < 0n) {
        amountsValid = false;
      }

      weights.push(weight);
      total += weight;
    }

    if (!amountsValid || total <= 0n) {
      return yield* invalidRatios(ratios);
    }

    return { maxScale, total, weights };
  });

const activeIndices = (weights: ReadonlyArray<bigint>): Array<number> => {
  const indices: Array<number> = [];

  for (let index = 0; index < weights.length; index += 1) {
    const weight = weights[index] ?? 0n;

    if (weight > 0n) {
      indices.push(index);
    }
  }

  return indices;
};

const compareWeight = Order.make<readonly [bigint, number]>(
  ([leftWeight, leftIndex], [rightWeight, rightIndex]) => {
    if (leftWeight > rightWeight) {
      return -1;
    }

    if (leftWeight < rightWeight) {
      return 1;
    }

    if (leftIndex < rightIndex) {
      return -1;
    }

    if (leftIndex > rightIndex) {
      return 1;
    }

    return 0;
  },
);

const remainderOrder = (
  strategy: RemainderStrategy,
  weights: ReadonlyArray<bigint>,
  total: bigint,
  absoluteAmount: bigint,
): ReadonlyArray<number> => {
  const active = activeIndices(weights);

  if (strategy === "first") {
    return active;
  }

  if (strategy === "last") {
    return Array.reverse(active);
  }

  if (strategy === "highest-value") {
    return Array.sortWith(active, (index) => [weights[index] ?? 0n, index] as const, compareWeight);
  }

  return Array.sortWith(
    active,
    (index) => [(absoluteAmount * (weights[index] ?? 0n)) % total, index] as const,
    compareWeight,
  );
};

const allocateShares = (
  amount: bigint,
  normalized: NormalizedRatios,
  strategy: RemainderStrategy,
): ReadonlyArray<bigint> => {
  const negative = amount < 0n;
  const absoluteAmount = negative ? -amount : amount;

  const shares: Array<bigint> = Array.map(
    normalized.weights,
    (weight) => (absoluteAmount * weight) / normalized.total,
  );

  let allocated = 0n;

  for (const share of shares) {
    allocated += share;
  }

  let remainder = absoluteAmount - allocated;
  const ordered = remainderOrder(strategy, normalized.weights, normalized.total, absoluteAmount);
  let cursor = 0;

  while (remainder > 0n && ordered.length > 0) {
    const index = ordered[cursor % ordered.length];

    if (index === undefined) {
      break;
    }

    shares[index] = (shares[index] ?? 0n) + 1n;
    remainder -= 1n;
    cursor += 1;
  }

  return Array.map(shares, (share) => (negative ? -share : share));
};

export const allocate: {
  (
    ratios: ReadonlyArray<Ratio>,
    strategy?: RemainderStrategy,
  ): <C extends string>(
    self: Money.Money<C>,
  ) => Effect.Effect<ReadonlyArray<Money.Money<C>>, InvalidRatiosError>;
  <C extends string>(
    self: Money.Money<C>,
    ratios: ReadonlyArray<Ratio>,
    strategy?: RemainderStrategy,
  ): Effect.Effect<ReadonlyArray<Money.Money<C>>, InvalidRatiosError>;
} = dual(
  (args) => Money.isMoney(args[0]),
  <C extends string>(
    self: Money.Money<C>,
    ratios: ReadonlyArray<Ratio>,
    strategy: RemainderStrategy = "highest-value",
  ): Effect.Effect<ReadonlyArray<Money.Money<C>>, InvalidRatiosError> =>
    Effect.gen(function* () {
      const normalized = yield* normalizeRatios(ratios);
      const newScale = self.scale + normalized.maxScale;

      if (!isValidScale(newScale)) {
        return yield* invalidRatios(ratios);
      }

      const scaledAmount = self.amount * self.currency.base ** BigInt(normalized.maxScale);
      const shares = allocateShares(scaledAmount, normalized, strategy);

      return yield* Effect.forEach(
        shares,
        (share) =>
          Money.make(self.currency, share, newScale).pipe(
            Effect.mapError(() => invalidRatios(ratios)),
          ),
        { concurrency: 1 },
      );
    }),
);
