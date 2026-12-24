import { die, runSync, type Effect } from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type * as Model from "./Model.ts";
import type { PricingRule } from "./Rule.ts";

const isPricingRule = <E, R>(
  value: PricingRule<never, E, R> | Model.PricingState,
): value is PricingRule<never, E, R> => Predicate.isFunction(value);

const curriedByRule =
  <E, R>(
    rule: PricingRule<never, E, R>,
  ): ((state: Model.PricingState) => Effect<Model.PricingState, E, R>) =>
  (state) =>
    rule(state);

const curriedByState =
  <E, R>(
    state: Model.PricingState,
  ): ((rule: PricingRule<never, E, R>) => Effect<Model.PricingState, E, R>) =>
  (rule) =>
    rule(state);

export function evaluate<E = never, R = never>(
  rule: PricingRule<never, E, R>,
  state: Model.PricingState,
): Effect<Model.PricingState, E, R>;
export function evaluate<E = never, R = never>(
  state: Model.PricingState,
  rule: PricingRule<never, E, R>,
): Effect<Model.PricingState, E, R>;
export function evaluate<E = never, R = never>(
  rule: PricingRule<never, E, R>,
): (state: Model.PricingState) => Effect<Model.PricingState, E, R>;
export function evaluate<E = never, R = never>(
  state: Model.PricingState,
): (rule: PricingRule<never, E, R>) => Effect<Model.PricingState, E, R>;
export function evaluate<E = never, R = never>(
  first: PricingRule<never, E, R> | Model.PricingState,
  second?: PricingRule<never, E, R> | Model.PricingState,
):
  | Effect<Model.PricingState, E, R>
  | ((state: Model.PricingState) => Effect<Model.PricingState, E, R>)
  | ((rule: PricingRule<never, E, R>) => Effect<Model.PricingState, E, R>) {
  if (second === undefined) {
    return isPricingRule(first) ? curriedByRule(first) : curriedByState(first);
  }

  if (isPricingRule(first)) {
    return isPricingRule(second) ? die("Invalid evaluate arguments") : first(second);
  }

  return isPricingRule(second) ? second(first) : die("Invalid evaluate arguments");
}

const curriedPureByRule =
  (rule: PricingRule<never, never, never>): ((state: Model.PricingState) => Model.PricingState) =>
  (state) =>
    runSync(rule(state));

const curriedPureByState =
  (state: Model.PricingState): ((rule: PricingRule<never, never, never>) => Model.PricingState) =>
  (rule) =>
    runSync(rule(state));

export function evaluatePure(
  rule: PricingRule<never, never, never>,
  state: Model.PricingState,
): Model.PricingState;
export function evaluatePure(
  state: Model.PricingState,
  rule: PricingRule<never, never, never>,
): Model.PricingState;
export function evaluatePure(
  rule: PricingRule<never, never, never>,
): (state: Model.PricingState) => Model.PricingState;
export function evaluatePure(
  state: Model.PricingState,
): (rule: PricingRule<never, never, never>) => Model.PricingState;
export function evaluatePure(
  first: PricingRule<never, never, never> | Model.PricingState,
  second?: PricingRule<never, never, never> | Model.PricingState,
):
  | Model.PricingState
  | ((state: Model.PricingState) => Model.PricingState)
  | ((rule: PricingRule<never, never, never>) => Model.PricingState) {
  if (second === undefined) {
    return isPricingRule(first) ? curriedPureByRule(first) : curriedPureByState(first);
  }

  if (isPricingRule(first)) {
    if (isPricingRule(second)) {
      throw new Error("Invalid evaluatePure arguments");
    }

    return runSync(first(second));
  }

  if (!isPricingRule(second)) {
    throw new Error("Invalid evaluatePure arguments");
  }

  return runSync(second(first));
}
