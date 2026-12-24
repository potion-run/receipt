import type {
  CurrencyMismatchError,
  InvalidAmountError,
  InvalidRatiosError,
} from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import type { PricingRule } from "./Rule.ts";
import * as Trace from "./Trace.ts";

export const PromotionClass = Schema.Literals(["product", "order", "shipping"]);

export type PromotionClass = typeof PromotionClass.Type;

export class CombinesWith extends Schema.Class<CombinesWith, { readonly brand: unique symbol }>(
  "CombinesWith",
)({
  product: Schema.Boolean,
  order: Schema.Boolean,
  shipping: Schema.Boolean,
}) {}

export type PromoCandidateError = PricingError | InvalidAmountError | InvalidRatiosError;

export interface PromotionCandidate<E = PromoCandidateError, R = never> {
  readonly id: string;
  readonly label: string;
  readonly promotionClass: PromotionClass;
  readonly combinesWith: CombinesWith;
  readonly rule: PricingRule<never, E, R>;
  readonly priority?: number;
  readonly exclusiveGroup?: string;
  readonly budgetRemaining?: Money.Money<string>;
}

export interface PromoSolverOptions {
  readonly maxStackDepth?: number;
  readonly maxCandidates?: number;
}

export class PromoSolveResult extends Schema.Class<
  PromoSolveResult,
  { readonly brand: unique symbol }
>("PromoSolveResult")({
  state: Model.PricingState,
  appliedIds: Schema.Array(Schema.String),
  rejectedIds: Schema.Array(Schema.String),
  trace: Schema.Array(Trace.TraceEntry),
}) {}

const defaultMaxStackDepth = 8;

const defaultMaxCandidates = 12;

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const allows = (combinesWith: CombinesWith, promotionClass: PromotionClass): boolean =>
  combinesWith[promotionClass];

export const canCombine = <E1 = never, R1 = never, E2 = never, R2 = never>(
  left: PromotionCandidate<E1, R1>,
  right: PromotionCandidate<E2, R2>,
): boolean => {
  const sameExclusiveGroup =
    left.exclusiveGroup !== undefined &&
    right.exclusiveGroup !== undefined &&
    left.exclusiveGroup === right.exclusiveGroup;

  return (
    allows(left.combinesWith, right.promotionClass) &&
    allows(right.combinesWith, left.promotionClass) &&
    !sameExclusiveGroup
  );
};

const classRank = (promotionClass: PromotionClass): number => {
  switch (promotionClass) {
    case "product":
      return 0;
    case "order":
      return 1;
    case "shipping":
      return 2;
  }
};

const compareStrings = (left: string, right: string): -1 | 0 | 1 =>
  left < right ? -1 : left > right ? 1 : 0;

interface PrecedenceCandidate {
  readonly id: string;
  readonly promotionClass: PromotionClass;
  readonly priority?: number;
}

const compareCandidatePrecedence = (
  left: PrecedenceCandidate,
  right: PrecedenceCandidate,
): -1 | 0 | 1 => {
  const classDifference = classRank(left.promotionClass) - classRank(right.promotionClass);

  if (classDifference !== 0) {
    return classDifference < 0 ? -1 : 1;
  }

  const leftPriority = left.priority ?? 0;
  const rightPriority = right.priority ?? 0;

  if (leftPriority !== rightPriority) {
    return leftPriority > rightPriority ? -1 : 1;
  }

  return compareStrings(left.id, right.id);
};

const isExhausted = <E, R>(candidate: PromotionCandidate<E, R>): boolean =>
  candidate.budgetRemaining !== undefined && !Money.isPositive(candidate.budgetRemaining);

const updateState = (
  state: Model.PricingState,
  adjustments: ReadonlyArray<Model.Adjustment>,
  fees: ReadonlyArray<Model.FeeLine>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments,
    taxLines: state.taxLines,
    fees,
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const adjustAmount = (
  adjustment: Model.Adjustment,
  amount: Money.Money<string>,
): Model.Adjustment =>
  adjustment.lineId === undefined
    ? Model.Adjustment.make({ id: adjustment.id, label: adjustment.label, amount })
    : Model.Adjustment.make({
        id: adjustment.id,
        label: adjustment.label,
        amount,
        lineId: adjustment.lineId,
      });

const trimAdjustments = (
  adjustments: ReadonlyArray<Model.Adjustment>,
  excess: Money.Money<string>,
): Effect.Effect<ReadonlyArray<Model.Adjustment>, CurrencyMismatchError> => {
  if (adjustments.length === 0 || !Money.isPositive(excess)) {
    return Effect.succeed(adjustments);
  }

  const lastIndex = adjustments.length - 1;
  const last = adjustments[lastIndex];

  if (last === undefined) {
    return Effect.succeed(adjustments);
  }

  const before = adjustments.slice(0, lastIndex);

  if (!Money.isPositive(last.amount)) {
    return Effect.map(trimAdjustments(before, excess), (trimmed) => Array.append(trimmed, last));
  }

  return Effect.gen(function* () {
    const remaining = yield* Money.subtract(excess, last.amount);

    if (Money.isPositive(remaining)) {
      return yield* trimAdjustments(before, remaining);
    }

    const nextAmount = yield* Money.subtract(last.amount, excess);

    if (Money.isZero(nextAmount)) {
      return before;
    }

    return Array.append(before, adjustAmount(last, nextAmount));
  });
};

const feeWithAmount = (fee: Model.FeeLine, amount: Money.Money<string>): Model.FeeLine =>
  Model.FeeLine.make({
    id: fee.id,
    name: fee.name,
    amount,
    isTaxable: fee.isTaxable,
    isDiscountable: fee.isDiscountable,
  });

interface FeeRestoration {
  readonly fees: ReadonlyArray<Model.FeeLine>;
  readonly remaining: Money.Money<string>;
}

const restoreCurrentFeeReductions = (
  beforeFees: ReadonlyArray<Model.FeeLine>,
  currentFees: ReadonlyArray<Model.FeeLine>,
  excess: Money.Money<string>,
): Effect.Effect<FeeRestoration, PricingError> =>
  Effect.reduce(
    currentFees,
    (): FeeRestoration => ({ fees: [], remaining: excess }),
    (accumulator, fee) =>
      Effect.gen(function* () {
        if (!Money.isPositive(accumulator.remaining)) {
          return { fees: Array.append(accumulator.fees, fee), remaining: accumulator.remaining };
        }

        const before = Array.findFirst(beforeFees, (candidate) => candidate.id === fee.id);

        if (Option.isNone(before)) {
          return { fees: Array.append(accumulator.fees, fee), remaining: accumulator.remaining };
        }

        const reduction = yield* Money.subtract(before.value.amount, fee.amount);

        if (!Money.isPositive(reduction)) {
          return { fees: Array.append(accumulator.fees, fee), remaining: accumulator.remaining };
        }

        const restoreAll = yield* Money.lessThanOrEqual(reduction, accumulator.remaining);

        if (restoreAll) {
          const nextRemaining = yield* Money.subtract(accumulator.remaining, reduction);
          const restoredFee = feeWithAmount(fee, before.value.amount);

          return { fees: Array.append(accumulator.fees, restoredFee), remaining: nextRemaining };
        }

        const nextAmount = yield* Money.add(fee.amount, accumulator.remaining);
        const zero = yield* Money.zero(fee.amount.currency, fee.amount.scale);

        return {
          fees: Array.append(accumulator.fees, feeWithAmount(fee, nextAmount)),
          remaining: zero,
        };
      }),
  );

const restoreRemovedFees = (
  beforeFees: ReadonlyArray<Model.FeeLine>,
  currentFees: ReadonlyArray<Model.FeeLine>,
  restored: FeeRestoration,
): Effect.Effect<FeeRestoration, PricingError> =>
  Effect.reduce(
    beforeFees,
    () => restored,
    (accumulator, beforeFee) =>
      Effect.gen(function* () {
        if (!Money.isPositive(accumulator.remaining)) {
          return accumulator;
        }

        const present = Array.some(currentFees, (fee) => fee.id === beforeFee.id);

        if (present) {
          return accumulator;
        }

        const restoreAll = yield* Money.lessThanOrEqual(beforeFee.amount, accumulator.remaining);

        if (restoreAll) {
          const nextRemaining = yield* Money.subtract(accumulator.remaining, beforeFee.amount);

          return {
            fees: Array.append(accumulator.fees, beforeFee),
            remaining: nextRemaining,
          };
        }

        const zero = yield* Money.zero(beforeFee.amount.currency, beforeFee.amount.scale);

        return {
          fees: Array.append(accumulator.fees, feeWithAmount(beforeFee, accumulator.remaining)),
          remaining: zero,
        };
      }),
  );

const restoreFeeReductions = (
  beforeFees: ReadonlyArray<Model.FeeLine>,
  currentFees: ReadonlyArray<Model.FeeLine>,
  excess: Money.Money<string>,
): Effect.Effect<ReadonlyArray<Model.FeeLine>, PricingError> =>
  Effect.gen(function* () {
    const restored = yield* restoreCurrentFeeReductions(beforeFees, currentFees, excess);

    if (!Money.isPositive(restored.remaining)) {
      return restored.fees;
    }

    const withRemoved = yield* restoreRemovedFees(beforeFees, currentFees, restored);

    return withRemoved.fees;
  });

const capCandidate = (
  beforeState: Model.PricingState,
  afterState: Model.PricingState,
  budget: Money.Money<string>,
): Effect.Effect<Model.PricingState, PricingError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(beforeState.currency);
    const beforeDiscounts = yield* Ledger.discounts(beforeState);
    const afterDiscounts = yield* Ledger.discounts(afterState);
    const discountDelta = yield* Money.subtract(afterDiscounts, beforeDiscounts);
    const discountIncrease = Money.isPositive(discountDelta) ? discountDelta : zero;
    const discountExceeds = yield* Money.greaterThan(discountIncrease, budget);
    const discountExcess = discountExceeds ? yield* Money.subtract(discountIncrease, budget) : zero;

    const adjustments = discountExceeds
      ? yield* trimAdjustments(afterState.adjustments, discountExcess)
      : afterState.adjustments;

    const discountState = discountExceeds
      ? updateState(afterState, adjustments, afterState.fees)
      : afterState;

    const cappedDiscount = discountExceeds ? budget : discountIncrease;
    const remainingBudget = yield* Money.subtract(budget, cappedDiscount);
    const beforeFees = yield* Ledger.fees(beforeState);
    const afterFees = yield* Ledger.fees(discountState);
    const feeDelta = yield* Money.subtract(beforeFees, afterFees);

    if (!Money.isPositive(feeDelta)) {
      return discountState;
    }

    const feeExceeds = Money.isPositive(remainingBudget)
      ? yield* Money.greaterThan(feeDelta, remainingBudget)
      : true;

    if (!feeExceeds) {
      return discountState;
    }

    const feeExcess = Money.isPositive(remainingBudget)
      ? yield* Money.subtract(feeDelta, remainingBudget)
      : feeDelta;

    const fees = yield* restoreFeeReductions(beforeState.fees, discountState.fees, feeExcess);

    return updateState(discountState, discountState.adjustments, fees);
  });

const applyCandidateState = <E, R>(
  state: Model.PricingState,
  candidate: PromotionCandidate<E, R>,
): Effect.Effect<Model.PricingState, E | PricingError, R> =>
  Effect.gen(function* () {
    const raw = yield* Effect.provideService(candidate.rule(state), Trace.TraceSink, Option.none());

    if (candidate.budgetRemaining === undefined) {
      return raw;
    }

    return yield* capCandidate(state, raw, candidate.budgetRemaining);
  });

interface ResolvedOptions {
  readonly maxStackDepth: number;
  readonly maxCandidates: number;
}

const resolveOptions = (
  options?: PromoSolverOptions,
): Effect.Effect<ResolvedOptions, InvalidPricingStateError> => {
  const maxStackDepth = options?.maxStackDepth ?? defaultMaxStackDepth;
  const maxCandidates = options?.maxCandidates ?? defaultMaxCandidates;

  if (!Number.isInteger(maxStackDepth) || maxStackDepth < 0) {
    return Effect.fail(
      invalid("options.maxStackDepth", "maxStackDepth must be a non-negative integer"),
    );
  }

  if (!Number.isInteger(maxCandidates) || maxCandidates <= 0) {
    return Effect.fail(
      invalid("options.maxCandidates", "maxCandidates must be a positive integer"),
    );
  }

  return Effect.succeed({ maxStackDepth, maxCandidates });
};

interface Selection<E, R> {
  readonly state: Model.PricingState;
  readonly selected: ReadonlyArray<PromotionCandidate<E, R>>;
  readonly prioritySum: number;
  readonly total: Money.Money<string>;
}

interface SingleEvaluation {
  readonly id: string;
  readonly total: Money.Money<string>;
}

const compareIdLists = (
  left: ReadonlyArray<string>,
  right: ReadonlyArray<string>,
  index = 0,
): -1 | 0 | 1 => {
  const leftId = left[index];
  const rightId = right[index];

  if (leftId === undefined || rightId === undefined) {
    if (left.length === right.length) {
      return 0;
    }

    return left.length < right.length ? -1 : 1;
  }

  if (leftId !== rightId) {
    return compareStrings(leftId, rightId);
  }

  return compareIdLists(left, right, index + 1);
};

const isBetterSelection = <E, R>(
  candidate: Selection<E, R>,
  current: Selection<E, R>,
): Effect.Effect<boolean, CurrencyMismatchError> =>
  Effect.gen(function* () {
    if (Money.equal(candidate.total, current.total)) {
      if (candidate.prioritySum !== current.prioritySum) {
        return candidate.prioritySum > current.prioritySum;
      }

      if (candidate.selected.length !== current.selected.length) {
        return candidate.selected.length < current.selected.length;
      }

      const candidateIds = Array.sort(
        Array.map(candidate.selected, (entry) => entry.id),
        compareStrings,
      );

      const currentIds = Array.sort(
        Array.map(current.selected, (entry) => entry.id),
        compareStrings,
      );

      return compareIdLists(candidateIds, currentIds) < 0;
    }

    return yield* Money.lessThan(candidate.total, current.total);
  });

const buildTrace = <E, R>(
  sorted: ReadonlyArray<PromotionCandidate<E, R>>,
  winner: Selection<E, R>,
  singles: ReadonlyArray<SingleEvaluation>,
): ReadonlyArray<Trace.TraceEntry> =>
  Array.flatMap(sorted, (candidate): ReadonlyArray<Trace.TraceEntry> => {
    if (Array.some(winner.selected, (selected) => selected === candidate)) {
      return [Trace.Applied.make({ ruleId: candidate.id, ruleLabel: candidate.label })];
    }

    if (isExhausted(candidate)) {
      return [
        Trace.Skipped.make({
          ruleId: candidate.id,
          ruleLabel: candidate.label,
          reason: "Promotion budget exhausted",
        }),
      ];
    }

    const conflict = Array.findFirst(
      winner.selected,
      (selected) => !canCombine(candidate, selected),
    );

    if (Option.isSome(conflict)) {
      return [
        Trace.Skipped.make({
          ruleId: candidate.id,
          ruleLabel: candidate.label,
          reason: `Incompatible with applied promotion: ${conflict.value.id}`,
        }),
      ];
    }

    const single = Array.findFirst(singles, (entry) => entry.id === candidate.id);
    const firstWinner = winner.selected[0];

    if (Option.isSome(single) && firstWinner !== undefined) {
      return [
        Trace.LostCompetition.make({
          ruleId: candidate.id,
          ruleLabel: candidate.label,
          winnerId: firstWinner.id,
          winnerLabel: firstWinner.label,
          grandTotal: single.value.total,
          winnerGrandTotal: winner.total,
        }),
      ];
    }

    const reason =
      winner.selected.length === 0
        ? "Did not reduce customer total"
        : "Maximum stack depth reached";

    return [Trace.Skipped.make({ ruleId: candidate.id, ruleLabel: candidate.label, reason })];
  });

export const solve = <E = never, R = never>(
  state: Model.PricingState,
  candidates: ReadonlyArray<PromotionCandidate<E, R>>,
  options?: PromoSolverOptions,
): Effect.Effect<PromoSolveResult, E | PricingError, R> =>
  Effect.gen(function* () {
    const resolved = yield* resolveOptions(options);

    if (candidates.length > resolved.maxCandidates) {
      return yield* invalid(
        "candidates",
        `Candidate count ${candidates.length} exceeds maxCandidates ${resolved.maxCandidates}`,
      );
    }

    const sorted = Array.sort(candidates, compareCandidatePrecedence);
    const initialTotal = yield* Ledger.grandTotal(state);

    const baseline: Selection<E, R> = {
      state,
      selected: [],
      prioritySum: 0,
      total: initialTotal,
    };

    const singlesRef = yield* Ref.make<ReadonlyArray<SingleEvaluation>>([]);

    const search = (
      index: number,
      current: Selection<E, R>,
    ): Effect.Effect<Selection<E, R>, E | PricingError, R> =>
      Effect.gen(function* () {
        const candidate = sorted[index];

        if (candidate === undefined) {
          return current;
        }

        const skipped = yield* search(index + 1, current);
        const depthExceeded = current.selected.length >= resolved.maxStackDepth;

        const compatible = Array.every(current.selected, (selected) =>
          canCombine(candidate, selected),
        );

        if (isExhausted(candidate) || depthExceeded || !compatible) {
          return skipped;
        }

        const nextState = yield* applyCandidateState(current.state, candidate);
        const nextTotal = yield* Ledger.grandTotal(nextState);

        if (current.selected.length === 0) {
          yield* Ref.update(singlesRef, (entries) =>
            Array.append(entries, { id: candidate.id, total: nextTotal }),
          );
        }

        const nextSelection: Selection<E, R> = {
          state: nextState,
          selected: Array.append(current.selected, candidate),
          prioritySum: current.prioritySum + (candidate.priority ?? 0),
          total: nextTotal,
        };

        const included = yield* search(index + 1, nextSelection);
        const includedIsBetter = yield* isBetterSelection(included, skipped);

        return includedIsBetter ? included : skipped;
      });

    const winner = yield* search(0, baseline);
    const singles = yield* Ref.get(singlesRef);
    const trace = buildTrace(sorted, winner, singles);
    const appliedIds = Array.map(winner.selected, (candidate) => candidate.id);

    const rejectedIds = Array.flatMap(sorted, (candidate) =>
      Array.some(winner.selected, (selected) => selected === candidate) ? [] : [candidate.id],
    );

    return PromoSolveResult.make({
      state: winner.state,
      appliedIds,
      rejectedIds,
      trace,
    });
  });

export const rule =
  <E = never, R = never>(
    candidates: ReadonlyArray<PromotionCandidate<E, R>>,
    options?: PromoSolverOptions,
  ): PricingRule<never, E | PricingError, R> =>
  (state) =>
    Effect.gen(function* () {
      const result = yield* solve(state, candidates, options);

      yield* Effect.forEach(result.trace, (entry) => Trace.recordTrace(entry), {
        concurrency: 1,
      });

      return result.state;
    });
