import * as AllocateApi from "@recipt/money/Allocate";
import type { Ratio, RemainderStrategy } from "@recipt/money/Allocate";
import type {
  CurrencyMismatchError,
  InvalidAmountError,
  InvalidRatiosError,
  InvalidScaleError,
} from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Discount from "./Discount.ts";
import type { PricingError } from "./Error.ts";
import * as Fee from "./Fee.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import { AllocationRemainderPolicy } from "./Service.ts";
import * as Spec from "./Spec.ts";

export type PricingRule<_Ctx = Model.PricingState, E = never, R = never> = (
  state: Model.PricingState,
) => Effect.Effect<Model.PricingState, E, R>;

export type StatePredicate<E = never, R = never> = (
  state: Model.PricingState,
) => boolean | Effect.Effect<boolean, E, R>;

export type LineTransform<E = never, R = never> = (
  line: Model.LineItem,
  index: number,
) => Model.LineItem | Effect.Effect<Model.LineItem, E, R>;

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

const lineWeights = (
  state: Model.PricingState,
): Effect.Effect<ReadonlyArray<bigint>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const grosses = yield* Effect.forEach(state.lines, (line) => Ledger.lineGross(line), {
      concurrency: 1,
    });

    const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

    const weights = Array.map(
      grosses,
      (gross) => Money.abs(gross).amount * state.currency.base ** BigInt(maxScale - gross.scale),
    );

    const hasPositive = Array.some(weights, (weight) => weight > 0n);

    return hasPositive ? weights : Array.map(state.lines, () => 1n);
  });

const allocateAdjustment = (
  adjustment: Model.Adjustment,
  lines: ReadonlyArray<Model.LineItem>,
  weights: ReadonlyArray<Ratio>,
  strategy: RemainderStrategy,
): Effect.Effect<ReadonlyArray<Model.Adjustment>, InvalidRatiosError> => {
  if (adjustment.lineId !== undefined || lines.length === 0) {
    return Effect.succeed([adjustment]);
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
    const weights = yield* lineWeights(state);

    const allocated = yield* Effect.forEach(
      state.adjustments,
      (adjustment) => allocateAdjustment(adjustment, state.lines, weights, strategy),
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
