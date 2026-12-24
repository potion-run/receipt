import * as AllocateApi from "@recipt/money/Allocate";
import type { Ratio, RemainderStrategy } from "@recipt/money/Allocate";
import type {
  CurrencyMismatchError,
  InvalidAmountError,
  InvalidRatiosError,
  InvalidScaleError,
} from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import type * as Quantity from "@recipt/units/Quantity";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { dual } from "effect/Function";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Discount from "./Discount.ts";
import type { PricingError } from "./Error.ts";
import * as Fee from "./Fee.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import { AllocationRemainderPolicy } from "./Service.ts";
import * as Spec from "./Spec.ts";
import * as Trace from "./Trace.ts";

export type PricingRule<_Ctx = Model.PricingState, E = never, R = never> = (
  state: Model.PricingState,
) => Effect.Effect<Model.PricingState, E, R>;

export type StatePredicate<E = never, R = never> = (
  state: Model.PricingState,
) => boolean | Effect.Effect<boolean, E, R>;

export interface RuleMetadata {
  readonly id: string;
  readonly label?: string;
}

export type EligibilityCheck<E = never, R = never> = (
  state: Model.PricingState,
) => Trace.EligibilityResult | Effect.Effect<Trace.EligibilityResult, E, R>;

const ruleMetadata = new WeakMap<object, RuleMetadata>();

const entryFields = (
  metadata: RuleMetadata,
): { readonly ruleId: string; readonly ruleLabel?: string } =>
  metadata.label === undefined
    ? { ruleId: metadata.id }
    : { ruleId: metadata.id, ruleLabel: metadata.label };

export type LineTransform<E = never, R = never> = (
  line: Model.LineItem,
  index: number,
) => Model.LineItem | Effect.Effect<Model.LineItem, E, R>;

export const hasTag: {
  (tag: string): (line: Model.LineItem) => boolean;
  (line: Model.LineItem, tag: string): boolean;
} = dual(2, (line: Model.LineItem, tag: string): boolean => line.tags?.includes(tag) ?? false);

export const inSeat: {
  (seat: string): (line: Model.LineItem) => boolean;
  (line: Model.LineItem, seat: string): boolean;
} = dual(2, (line: Model.LineItem, seat: string): boolean => line.seat === seat);

export const inCourse: {
  (course: string): (line: Model.LineItem) => boolean;
  (line: Model.LineItem, course: string): boolean;
} = dual(2, (line: Model.LineItem, course: string): boolean => line.course === course);

type RuleOrRules<E, R> = PricingRule<never, E, R> | ReadonlyArray<PricingRule<never, E, R>>;

type CapError = CurrencyMismatchError | InvalidScaleError;

type AllocationError = CurrencyMismatchError | InvalidRatiosError;

const updateState = (
  state: Model.PricingState,
  lines: ReadonlyArray<Model.LineItem>,
  adjustments: ReadonlyArray<Model.Adjustment>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines,
    adjustments,
    taxLines: state.taxLines,
    fees: state.fees,
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const isRuleArray = <E, R>(
  input: RuleOrRules<E, R>,
): input is ReadonlyArray<PricingRule<never, E, R>> => Array.isArray(input);

const normalizeRules = <E, R>(
  inputs: ReadonlyArray<RuleOrRules<E, R>>,
): ReadonlyArray<PricingRule<never, E, R>> =>
  Array.flatMap(inputs, (input) => (isRuleArray(input) ? input : [input]));

export const identity: PricingRule<never, never, never> = (state) => Effect.succeed(state);

export function sequence<E = never, R = never>(
  rules: ReadonlyArray<PricingRule<never, E, R>>,
): PricingRule<never, E, R>;
export function sequence<E = never, R = never>(
  ...rules: ReadonlyArray<PricingRule<never, E, R>>
): PricingRule<never, E, R>;
export function sequence<E = never, R = never>(
  ...inputs: ReadonlyArray<RuleOrRules<E, R>>
): PricingRule<never, E, R> {
  const rules = normalizeRules(inputs);

  return (state) =>
    Effect.reduce(
      rules,
      () => state,
      (current, rule) => rule(current),
    );
}

const resolvePredicate = <E, R>(
  predicate: StatePredicate<E, R>,
  state: Model.PricingState,
): Effect.Effect<boolean, E, R> => {
  const result = predicate(state);

  return Predicate.isBoolean(result) ? Effect.succeed(result) : result;
};

const applyWhen =
  <PredE, PredR, RuleE, RuleR>(
    predicate: StatePredicate<PredE, PredR>,
    rule: PricingRule<never, RuleE, RuleR>,
  ): PricingRule<never, PredE | RuleE, PredR | RuleR> =>
  (state) =>
    Effect.gen(function* () {
      const matches = yield* resolvePredicate(predicate, state);

      return matches ? yield* rule(state) : state;
    });

export function when<PredE = never, PredR = never, RuleE = never, RuleR = never>(
  predicate: StatePredicate<PredE, PredR>,
  rule: PricingRule<never, RuleE, RuleR>,
): PricingRule<never, PredE | RuleE, PredR | RuleR>;
export function when<PredE = never, PredR = never>(
  predicate: StatePredicate<PredE, PredR>,
): <RuleE, RuleR>(
  rule: PricingRule<never, RuleE, RuleR>,
) => PricingRule<never, PredE | RuleE, PredR | RuleR>;
export function when<PredE = never, PredR = never, RuleE = never, RuleR = never>(
  predicate: StatePredicate<PredE, PredR>,
  rule?: PricingRule<never, RuleE, RuleR>,
):
  | PricingRule<never, PredE | RuleE, PredR | RuleR>
  | ((rule: PricingRule<never, RuleE, RuleR>) => PricingRule<never, PredE | RuleE, PredR | RuleR>) {
  if (rule === undefined) {
    return (nextRule: PricingRule<never, RuleE, RuleR>) => applyWhen(predicate, nextRule);
  }

  return applyWhen(predicate, rule);
}

const resolveEligibility = <E, R>(
  check: EligibilityCheck<E, R>,
  state: Model.PricingState,
): Effect.Effect<Trace.EligibilityResult, E, R> => {
  const result = check(state);

  return Effect.isEffect(result) ? result : Effect.succeed(result);
};

interface SkippedFields {
  readonly ruleId: string;
  readonly ruleLabel?: string;
  readonly reason: string;
  readonly missingAmount?: Money.Money<string>;
  readonly missingQuantity?: Quantity.Quantity<string>;
  readonly hint?: string;
}

const withMissing = (fields: SkippedFields, result: Trace.Ineligible): SkippedFields => {
  const withAmount =
    result.missingAmount === undefined
      ? fields
      : { ...fields, missingAmount: result.missingAmount };

  const withQuantity =
    result.missingQuantity === undefined
      ? withAmount
      : { ...withAmount, missingQuantity: result.missingQuantity };

  return withQuantity;
};

const skippedEntry = (
  metadata: RuleMetadata,
  result: Trace.Ineligible,
  hint: Option.Option<string>,
): Trace.Skipped => {
  const fields = withMissing({ ...entryFields(metadata), reason: result.reason }, result);

  return Option.match(hint, {
    onNone: () => Trace.Skipped.make(fields),
    onSome: (value) => Trace.Skipped.make({ ...fields, hint: value }),
  });
};

const applyWhenEligible = <E, R, RuleE, RuleR>(
  metadata: RuleMetadata,
  check: EligibilityCheck<E, R>,
  rule: PricingRule<never, RuleE, RuleR>,
): PricingRule<never, E | RuleE, R | RuleR> => {
  const wrapped: PricingRule<never, E | RuleE, R | RuleR> = (state) =>
    Effect.gen(function* () {
      const eligibility = yield* resolveEligibility(check, state);

      if (Schema.is(Trace.Ineligible)(eligibility)) {
        const hint = Trace.upsellHint(
          metadata.label ?? metadata.id,
          eligibility.missingAmount,
          eligibility.missingQuantity,
        );

        yield* Trace.recordTrace(skippedEntry(metadata, eligibility, hint));

        return state;
      }

      const next = yield* rule(state);

      yield* Trace.recordTrace(Trace.Applied.make(entryFields(metadata)));

      return next;
    });

  ruleMetadata.set(wrapped, metadata);

  return wrapped;
};

const curriedWhenEligible =
  <E, R>(metadata: RuleMetadata, check: EligibilityCheck<E, R>) =>
  <RuleE, RuleR>(
    rule: PricingRule<never, RuleE, RuleR>,
  ): PricingRule<never, E | RuleE, R | RuleR> =>
    applyWhenEligible(metadata, check, rule);

type CandidateInput<E, R, RuleE, RuleR> =
  | string
  | RuleMetadata
  | EligibilityCheck<E, R>
  | PricingRule<never, RuleE, RuleR>;

const isEligibilityCheckValue = <E, R, RuleE, RuleR>(
  value: CandidateInput<E, R, RuleE, RuleR>,
): value is EligibilityCheck<E, R> => Predicate.isFunction(value);

const isPricingRuleValue = <E, R, RuleE, RuleR>(
  value: CandidateInput<E, R, RuleE, RuleR>,
): value is PricingRule<never, RuleE, RuleR> => Predicate.isFunction(value);

const alwaysEligible: EligibilityCheck = () => Trace.Eligible.make({});

const whenEligibleFromCheck = <E, R, RuleE, RuleR>(
  check: EligibilityCheck<E, R>,
  candidate?: string | EligibilityCheck<E, R> | PricingRule<never, RuleE, RuleR>,
):
  | PricingRule<never, E | RuleE, R | RuleR>
  | (<NextE, NextR>(
      rule: PricingRule<never, NextE, NextR>,
    ) => PricingRule<never, E | NextE, R | NextR>) => {
  if (candidate === undefined || !isPricingRuleValue<E, R, RuleE, RuleR>(candidate)) {
    return curriedWhenEligible({ id: "rule" }, check);
  }

  return applyWhenEligible({ id: "rule" }, check, candidate);
};

const whenEligibleFromId = <E, R, RuleE, RuleR>(
  id: string,
  second?: string | EligibilityCheck<E, R> | PricingRule<never, RuleE, RuleR>,
  third?: EligibilityCheck<E, R> | PricingRule<never, RuleE, RuleR>,
  fourth?: PricingRule<never, RuleE, RuleR>,
):
  | PricingRule<never, E | RuleE, R | RuleR>
  | (<NextE, NextR>(
      rule: PricingRule<never, NextE, NextR>,
    ) => PricingRule<never, E | NextE, R | NextR>) => {
  if (Predicate.isString(second)) {
    if (third === undefined || !isEligibilityCheckValue<E, R, RuleE, RuleR>(third)) {
      return curriedWhenEligible({ id, label: second }, alwaysEligible);
    }

    if (fourth !== undefined) {
      return applyWhenEligible({ id, label: second }, third, fourth);
    }

    return curriedWhenEligible({ id, label: second }, third);
  }

  if (second === undefined || !isEligibilityCheckValue<E, R, RuleE, RuleR>(second)) {
    return curriedWhenEligible({ id }, alwaysEligible);
  }

  if (third === undefined) {
    return curriedWhenEligible({ id }, second);
  }

  if (!isPricingRuleValue<E, R, RuleE, RuleR>(third)) {
    return curriedWhenEligible({ id }, second);
  }

  return applyWhenEligible({ id }, second, third);
};

const whenEligibleFromMetadata = <E, R, RuleE, RuleR>(
  metadata: RuleMetadata,
  second?: string | EligibilityCheck<E, R> | PricingRule<never, RuleE, RuleR>,
  third?: EligibilityCheck<E, R> | PricingRule<never, RuleE, RuleR>,
):
  | PricingRule<never, E | RuleE, R | RuleR>
  | (<NextE, NextR>(
      rule: PricingRule<never, NextE, NextR>,
    ) => PricingRule<never, E | NextE, R | NextR>) => {
  if (second === undefined || !isEligibilityCheckValue<E, R, RuleE, RuleR>(second)) {
    return curriedWhenEligible(metadata, alwaysEligible);
  }

  if (third === undefined) {
    return curriedWhenEligible(metadata, second);
  }

  if (!isPricingRuleValue<E, R, RuleE, RuleR>(third)) {
    return curriedWhenEligible(metadata, second);
  }

  return applyWhenEligible(metadata, second, third);
};

export function whenEligible<E = never, R = never, RuleE = never, RuleR = never>(
  metadata: RuleMetadata,
  check: EligibilityCheck<E, R>,
  rule: PricingRule<never, RuleE, RuleR>,
): PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never, RuleE = never, RuleR = never>(
  id: string,
  label: string,
  check: EligibilityCheck<E, R>,
  rule: PricingRule<never, RuleE, RuleR>,
): PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never, RuleE = never, RuleR = never>(
  id: string,
  check: EligibilityCheck<E, R>,
  rule: PricingRule<never, RuleE, RuleR>,
): PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never, RuleE = never, RuleR = never>(
  check: EligibilityCheck<E, R>,
  rule: PricingRule<never, RuleE, RuleR>,
): PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never>(
  metadata: RuleMetadata,
  check: EligibilityCheck<E, R>,
): <RuleE, RuleR>(
  rule: PricingRule<never, RuleE, RuleR>,
) => PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never>(
  id: string,
  label: string,
  check: EligibilityCheck<E, R>,
): <RuleE, RuleR>(
  rule: PricingRule<never, RuleE, RuleR>,
) => PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never>(
  id: string,
  check: EligibilityCheck<E, R>,
): <RuleE, RuleR>(
  rule: PricingRule<never, RuleE, RuleR>,
) => PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never>(
  check: EligibilityCheck<E, R>,
): <RuleE, RuleR>(
  rule: PricingRule<never, RuleE, RuleR>,
) => PricingRule<never, E | RuleE, R | RuleR>;
export function whenEligible<E = never, R = never, RuleE = never, RuleR = never>(
  first: string | RuleMetadata | EligibilityCheck<E, R>,
  second?: string | EligibilityCheck<E, R> | PricingRule<never, RuleE, RuleR>,
  third?: EligibilityCheck<E, R> | PricingRule<never, RuleE, RuleR>,
  fourth?: PricingRule<never, RuleE, RuleR>,
):
  | PricingRule<never, E | RuleE, R | RuleR>
  | (<NextE, NextR>(
      rule: PricingRule<never, NextE, NextR>,
    ) => PricingRule<never, E | NextE, R | NextR>) {
  if (Predicate.isFunction(first)) {
    return whenEligibleFromCheck<E, R, RuleE, RuleR>(first, second);
  }

  if (Predicate.isString(first)) {
    return whenEligibleFromId<E, R, RuleE, RuleR>(first, second, third, fourth);
  }

  return whenEligibleFromMetadata<E, R, RuleE, RuleR>(first, second, third);
}

const isLineEffect = <E, R>(
  value: Model.LineItem | Effect.Effect<Model.LineItem, E, R>,
): value is Effect.Effect<Model.LineItem, E, R> => Effect.isEffect(value);

const resolveLineTransform = <E, R>(
  transform: LineTransform<E, R>,
  line: Model.LineItem,
  index: number,
): Effect.Effect<Model.LineItem, E, R> => {
  const result = transform(line, index);

  return isLineEffect(result) ? result : Effect.succeed(result);
};

export const forLines =
  <E = never, R = never>(transform: LineTransform<E, R>): PricingRule<never, E, R> =>
  (state) =>
    Effect.gen(function* () {
      const lines = yield* Effect.forEach(
        state.lines,
        (line, index) => resolveLineTransform(transform, line, index),
        { concurrency: 1 },
      );

      return updateState(state, lines, state.adjustments);
    });

const pickLowerTotal = (
  current: Model.PricingState,
  candidate: Model.PricingState,
): Effect.Effect<Model.PricingState, PricingError> =>
  Effect.gen(function* () {
    const currentTotal = yield* Ledger.grandTotal(current);
    const candidateTotal = yield* Ledger.grandTotal(candidate);
    const lower = yield* Money.lessThan(candidateTotal, currentTotal);

    return lower ? candidate : current;
  });

const metadataFromRule = <E, R>(
  rule: PricingRule<never, E, R>,
  index: number,
  entries: ReadonlyArray<Trace.TraceEntry>,
): RuleMetadata => {
  const attached = ruleMetadata.get(rule);

  if (attached !== undefined) {
    return attached;
  }

  return Option.match(Array.head(entries), {
    onNone: () => ({ id: `rule-${index + 1}` }),
    onSome: (entry) =>
      entry.ruleLabel === undefined
        ? { id: entry.ruleId }
        : { id: entry.ruleId, label: entry.ruleLabel },
  });
};

interface TracedCandidate {
  readonly metadata: RuleMetadata;
  readonly state: Model.PricingState;
  readonly entries: ReadonlyArray<Trace.TraceEntry>;
  readonly grandTotal: Money.Money<string>;
  readonly skipped: boolean;
}

const evaluateTracedBestOf = <E, R>(
  rules: ReadonlyArray<PricingRule<never, E, R>>,
  state: Model.PricingState,
  sink: Trace.TraceSink,
): Effect.Effect<Model.PricingState, E | PricingError, R> =>
  Effect.gen(function* () {
    const candidates: ReadonlyArray<TracedCandidate> = yield* Effect.forEach(
      rules,
      (rule, index) =>
        Effect.gen(function* () {
          const entriesRef = yield* Ref.make<ReadonlyArray<Trace.TraceEntry>>([]);

          const candidateSink: Trace.TraceSink = {
            record: (entry) => Ref.update(entriesRef, (current) => Array.append(current, entry)),
          };

          const candidateState = yield* Effect.provideService(
            rule(state),
            Trace.TraceSink,
            Option.some(candidateSink),
          );

          const entries = yield* Ref.get(entriesRef);
          const grandTotal = yield* Ledger.grandTotal(candidateState);
          const metadata = metadataFromRule(rule, index, entries);

          const skipped =
            entries.length > 0 &&
            Array.every(entries, Schema.is(Trace.Skipped)) &&
            Equal.equals(candidateState, state);

          return { metadata, state: candidateState, entries, grandTotal, skipped };
        }),
      { concurrency: 1 },
    );

    const first = candidates[0];

    if (first === undefined) {
      return state;
    }

    const selection = yield* Effect.reduce(
      candidates.slice(1),
      () => ({ index: 0, candidate: first }),
      (current, candidate, offset) =>
        Effect.gen(function* () {
          const lower = yield* Money.lessThan(candidate.grandTotal, current.candidate.grandTotal);

          return lower ? { index: offset + 1, candidate } : current;
        }),
    );

    const winner = selection.candidate;

    const emitted = Array.flatMap(candidates, (candidate, index) => {
      if (candidate.skipped) {
        return candidate.entries;
      }

      if (index === selection.index) {
        return candidate.entries.length > 0
          ? candidate.entries
          : [Trace.Applied.make(entryFields(candidate.metadata))];
      }

      const lostFields = {
        ...entryFields(candidate.metadata),
        winnerId: winner.metadata.id,
        grandTotal: candidate.grandTotal,
        winnerGrandTotal: winner.grandTotal,
      };

      return [
        winner.metadata.label === undefined
          ? Trace.LostCompetition.make(lostFields)
          : Trace.LostCompetition.make({ ...lostFields, winnerLabel: winner.metadata.label }),
      ];
    });

    yield* Effect.forEach(emitted, (entry) => sink.record(entry), { concurrency: 1 });

    return winner.state;
  });

export function bestOf<E = never, R = never>(
  rules: ReadonlyArray<PricingRule<never, E, R>>,
): PricingRule<never, E | PricingError, R>;
export function bestOf<E = never, R = never>(
  ...rules: ReadonlyArray<PricingRule<never, E, R>>
): PricingRule<never, E | PricingError, R>;
export function bestOf<E = never, R = never>(
  ...inputs: ReadonlyArray<RuleOrRules<E, R>>
): PricingRule<never, E | PricingError, R> {
  const rules = normalizeRules(inputs);

  return (state) =>
    Effect.gen(function* () {
      if (rules.length === 0) {
        return state;
      }

      const sink = yield* Trace.TraceSink;

      if (Option.isSome(sink)) {
        return yield* evaluateTracedBestOf(rules, state, sink.value);
      }

      const candidates = yield* Effect.forEach(rules, (rule) => rule(state), { concurrency: 1 });
      const [first, ...rest] = candidates;

      if (first === undefined) {
        return state;
      }

      return yield* Effect.reduce(
        rest,
        () => first,
        (current, candidate) => pickLowerTotal(current, candidate),
      );
    });
}

const runExclusive = <E, R>(
  rules: ReadonlyArray<PricingRule<never, E, R>>,
  index: number,
  state: Model.PricingState,
): Effect.Effect<Model.PricingState, E, R> => {
  const rule = rules[index];

  if (rule === undefined) {
    return Effect.succeed(state);
  }

  return Effect.gen(function* () {
    const candidate = yield* rule(state);

    return Equal.equals(candidate, state)
      ? yield* runExclusive(rules, index + 1, state)
      : candidate;
  });
};

export function exclusive<E = never, R = never>(
  rules: ReadonlyArray<PricingRule<never, E, R>>,
): PricingRule<never, E, R>;
export function exclusive<E = never, R = never>(
  ...rules: ReadonlyArray<PricingRule<never, E, R>>
): PricingRule<never, E, R>;
export function exclusive<E = never, R = never>(
  ...inputs: ReadonlyArray<RuleOrRules<E, R>>
): PricingRule<never, E, R> {
  const rules = normalizeRules(inputs);

  return (state) => runExclusive(rules, 0, state);
}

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
    return Effect.map(trimAdjustments(before, excess), (trimmed) => [...trimmed, last]);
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

    return [...before, adjustAmount(last, nextAmount)];
  });
};

const applyCap =
  <E, R>(
    limit: Money.Money<string>,
    rule: PricingRule<never, E, R>,
  ): PricingRule<never, E | CapError, R> =>
  (state) =>
    Effect.gen(function* () {
      const result = yield* rule(state);
      const discountTotal = yield* Ledger.discounts(result);
      const exceeds = yield* Money.lessThan(limit, discountTotal);

      if (!exceeds) {
        return result;
      }

      const excess = yield* Money.subtract(discountTotal, limit);
      const adjustments = yield* trimAdjustments(result.adjustments, excess);

      return updateState(result, result.lines, adjustments);
    });

export function cap<E = never, R = never>(
  limit: Money.Money<string>,
  rule: PricingRule<never, E, R>,
): PricingRule<never, E | CapError, R>;
export function cap<E = never, R = never>(
  limit: Money.Money<string>,
): (rule: PricingRule<never, E, R>) => PricingRule<never, E | CapError, R>;
export function cap<E, R>(
  limit: Money.Money<string>,
  rule?: PricingRule<never, E, R>,
):
  | PricingRule<never, E | CapError, R>
  | ((rule: PricingRule<never, E, R>) => PricingRule<never, E | CapError, R>) {
  if (rule === undefined) {
    return (nextRule: PricingRule<never, E, R>) => applyCap(limit, nextRule);
  }

  return applyCap(limit, rule);
}

const isRatioArray = (
  value: RemainderStrategy | ReadonlyArray<Ratio>,
): value is ReadonlyArray<Ratio> => Array.isArray(value);

const isRemainderStrategy = (
  value: RemainderStrategy | ReadonlyArray<Ratio>,
): value is RemainderStrategy => Predicate.isString(value);

const isPricingRule = <E, R>(
  value: PricingRule<never, E, R> | Money.Money<string> | RemainderStrategy,
): value is PricingRule<never, E, R> => Predicate.isFunction(value);

const isDiscountableLine = (line: Model.LineItem): boolean => line.isDiscountable !== false;

const discountableLines = (lines: ReadonlyArray<Model.LineItem>): ReadonlyArray<Model.LineItem> =>
  Array.filter(lines, isDiscountableLine);

const lineWeights = (
  state: Model.PricingState,
  lines: ReadonlyArray<Model.LineItem>,
): Effect.Effect<ReadonlyArray<bigint>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const grosses = yield* Effect.forEach(lines, (line) => Ledger.lineGross(line), {
      concurrency: 1,
    });

    const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

    const weights = Array.map(
      grosses,
      (gross) => Money.abs(gross).amount * state.currency.base ** BigInt(maxScale - gross.scale),
    );

    const hasPositive = Array.some(weights, (weight) => weight > 0n);

    return hasPositive ? weights : Array.map(lines, () => 1n);
  });

const allocateAdjustment = (
  adjustment: Model.Adjustment,
  lines: ReadonlyArray<Model.LineItem>,
  weights: ReadonlyArray<Ratio>,
  strategy: RemainderStrategy,
): Effect.Effect<ReadonlyArray<Model.Adjustment>, InvalidRatiosError> => {
  if (adjustment.lineId !== undefined) {
    return Effect.succeed([adjustment]);
  }

  if (lines.length === 0) {
    return Effect.succeed([]);
  }

  return Effect.map(AllocateApi.allocate(adjustment.amount, weights, strategy), (shares) =>
    Array.flatMap(shares, (share, index) => {
      const line = lines[index];

      if (line === undefined || Money.isZero(share)) {
        return [];
      }

      return [
        Model.Adjustment.make({
          id: `${adjustment.id}:${line.id}`,
          label: adjustment.label,
          amount: share,
          lineId: line.id,
        }),
      ];
    }),
  );
};

const allocateState = (
  state: Model.PricingState,
  strategy: RemainderStrategy,
): Effect.Effect<Model.PricingState, AllocationError> => {
  if (state.lines.length === 0 || state.adjustments.length === 0) {
    return Effect.succeed(state);
  }

  return Effect.gen(function* () {
    const lines = discountableLines(state.lines);

    if (lines.length === 0) {
      return updateState(
        state,
        state.lines,
        Array.filter(state.adjustments, (adjustment) => adjustment.lineId !== undefined),
      );
    }

    const weights = yield* lineWeights(state, lines);

    const allocated = yield* Effect.forEach(
      state.adjustments,
      (adjustment) => allocateAdjustment(adjustment, lines, weights, strategy),
      { concurrency: 1 },
    );

    return updateState(state, state.lines, Array.flatten(allocated));
  });
};

const applyAllocate =
  <E, R>(
    rule: PricingRule<never, E, R>,
    strategy?: RemainderStrategy,
  ): PricingRule<never, E | AllocationError, R> =>
  (state) =>
    Effect.gen(function* () {
      const result = yield* rule(state);
      const policy = strategy ?? (yield* AllocationRemainderPolicy);

      return yield* allocateState(result, policy);
    });

export function allocate<E = never, R = never>(
  rule: PricingRule<never, E, R>,
  strategy?: RemainderStrategy,
): PricingRule<never, E | AllocationError, R>;
export function allocate(
  money: Money.Money<string>,
  ratios: ReadonlyArray<Ratio>,
  strategy?: RemainderStrategy,
): Effect.Effect<ReadonlyArray<Money.Money<string>>, InvalidRatiosError>;
export function allocate(strategy?: RemainderStrategy): PricingRule<never, AllocationError, never>;
export function allocate<E = never, R = never>(
  first?: PricingRule<never, E, R> | Money.Money<string> | RemainderStrategy,
  second?: RemainderStrategy | ReadonlyArray<Ratio>,
  third?: RemainderStrategy,
):
  | PricingRule<never, E | AllocationError, R>
  | Effect.Effect<ReadonlyArray<Money.Money<string>>, InvalidRatiosError> {
  if (first === undefined) {
    return (state) =>
      Effect.gen(function* () {
        const strategy = yield* AllocationRemainderPolicy;

        return yield* allocateState(state, strategy);
      });
  }

  if (Money.isMoney(first)) {
    const ratios = second !== undefined && isRatioArray(second) ? second : [];

    if (third !== undefined) {
      return AllocateApi.allocate(first, ratios, third);
    }

    return Effect.gen(function* () {
      const strategy = yield* AllocationRemainderPolicy;

      return yield* AllocateApi.allocate(first, ratios, strategy);
    });
  }

  if (isPricingRule(first)) {
    const strategy = second !== undefined && isRemainderStrategy(second) ? second : undefined;

    return applyAllocate(first, strategy);
  }

  return applyAllocate(identity, first);
}

type SpecRuleError = PricingError | InvalidAmountError | InvalidRatiosError;

type SpecRule = PricingRule<never, SpecRuleError, never>;

const gateSpec = (rule: SpecRule, condition?: Spec.ConditionSpec): SpecRule =>
  condition === undefined ? rule : when((state) => Spec.conditionMatches(condition, state), rule);

const maybeAllocate = (rule: SpecRule, allocate?: boolean): SpecRule =>
  allocate === true ? Discount.proRata(rule) : rule;

const amountRule =
  (amountText: string, build: (amount: Money.Money<string>) => SpecRule): SpecRule =>
  (state) =>
    Effect.gen(function* () {
      const amount = yield* Spec.parseAmount(state.currency, amountText);

      return yield* build(amount)(state);
    });

const compileDiscount = (spec: Spec.DiscountSpec): SpecRule =>
  Match.value(spec).pipe(
    Match.tag("discount-percent", (value) => {
      const rule =
        value.lineId === undefined
          ? Discount.orderPercent(value.percent, value.label, value.id)
          : Discount.linePercent(value.percent, value.lineId, value.label, value.id);

      return gateSpec(maybeAllocate(rule, value.allocate), value.condition);
    }),
    Match.tag("discount-fixed", (value) => {
      const rule = amountRule(value.amount, (amount) =>
        value.lineId === undefined
          ? Discount.fixed(amount, value.label, value.id)
          : Discount.lineFixed(amount, value.lineId, value.label, value.id),
      );

      return gateSpec(maybeAllocate(rule, value.allocate), value.condition);
    }),
    Match.tag("discount-fixed-price", (value) => {
      const rule = amountRule(value.price, (price) =>
        Discount.fixedPrice(price, value.lineId, value.label, value.id),
      );

      return gateSpec(rule, value.condition);
    }),
    Match.tag("discount-buy-x-get-y", (value) => {
      const rule = Discount.buyXGetY(
        value.buyQuantity,
        value.getQuantity,
        value.label,
        value.id,
        value.sku,
      );

      return gateSpec(rule, value.condition);
    }),
    Match.tag("discount-tiered-volume", (value) => {
      const rule = Discount.tieredVolume(value.tiers, value.label, value.id);

      return gateSpec(rule, value.condition);
    }),
    Match.exhaustive,
  );

const compileFee = (spec: Spec.FeeSpec): SpecRule =>
  Match.value(spec).pipe(
    Match.tag("fee-fixed", (value) => {
      const rule = amountRule(value.amount, (amount) =>
        Fee.fixed(amount, value.name, value.isTaxable, value.isDiscountable, value.id),
      );

      return gateSpec(rule, value.condition);
    }),
    Match.tag("fee-percent", (value) => {
      const rule = Fee.percent(
        value.percent,
        value.name,
        value.isTaxable,
        value.isDiscountable,
        value.id,
      );

      return gateSpec(rule, value.condition);
    }),
    Match.exhaustive,
  );

export const fromSpec = (spec: Spec.RuleSpec): SpecRule =>
  Match.value(spec).pipe(
    Match.tag(
      "discount-percent",
      "discount-fixed",
      "discount-fixed-price",
      "discount-buy-x-get-y",
      "discount-tiered-volume",
      (value) => compileDiscount(value),
    ),
    Match.tag("fee-fixed", "fee-percent", (value) => compileFee(value)),
    Match.exhaustive,
  );
