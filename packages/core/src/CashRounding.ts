// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact cash rounding
import type { CurrencyMismatchError, InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import type { RoundingMode } from "@recipt/money/Rounding";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";

const defaultMode: RoundingMode = "half-ceil";

export type CashRoundingError =
  | CurrencyMismatchError
  | InvalidScaleError
  | InvalidPricingStateError;

export class CashRoundingResult extends Schema.Class<
  CashRoundingResult,
  { readonly brand: unique symbol }
>("CashRoundingResult")({
  original: Money.Schema,
  rounded: Money.Schema,
  adjustment: Money.Schema,
}) {}

export interface TenderRounding {
  readonly tender: string;
  readonly increment: Money.Money<string>;
  readonly mode?: RoundingMode;
}

const invalidIncrement = (): InvalidPricingStateError =>
  InvalidPricingStateError.make({
    field: "increment",
    reason: "Rounding increment must be positive",
  });

export const round = (
  amount: Money.Money<string>,
  increment: Money.Money<string>,
  mode: RoundingMode = defaultMode,
): Effect.Effect<CashRoundingResult, CashRoundingError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(amount.currency, amount.scale);
    const normalizedIncrement = yield* Money.add(zero, increment);

    if (!Money.isPositive(normalizedIncrement)) {
      return yield* invalidIncrement();
    }

    const scale = Math.max(amount.scale, normalizedIncrement.scale);
    const base = amount.currency.base;
    const amountScaled = amount.amount * base ** BigInt(scale - amount.scale);

    const incrementScaled =
      normalizedIncrement.amount * base ** BigInt(scale - normalizedIncrement.scale);

    const quotient = Rational.makeUnsafe(amountScaled, incrementScaled);
    const roundedQuotient = Rational.toBigDecimal(quotient, { scale: 0, mode });
    const roundedScaled = roundedQuotient.value * incrementScaled;
    const rounded = yield* Money.make(amount.currency, roundedScaled, scale);
    const normalizedAmount = yield* Money.make(amount.currency, amountScaled, scale);
    const adjustment = yield* Money.subtract(rounded, normalizedAmount);

    return CashRoundingResult.make({
      original: amount,
      rounded,
      adjustment,
    });
  });

export const adjustment = (
  amount: Money.Money<string>,
  increment: Money.Money<string>,
  mode: RoundingMode = defaultMode,
): Effect.Effect<Money.Money<string>, CashRoundingError> =>
  Effect.map(round(amount, increment, mode), (result) => result.adjustment);

export const rule = (
  tender: string,
  increment: Money.Money<string>,
  mode?: RoundingMode,
): TenderRounding => (mode === undefined ? { tender, increment } : { tender, increment, mode });

export const resolve = (
  rules: ReadonlyArray<TenderRounding>,
  tender: string,
): Option.Option<TenderRounding> => Array.findFirst(rules, (entry) => entry.tender === tender);

export const apply = (
  state: Model.PricingState,
  increment: Money.Money<string>,
  mode: RoundingMode = defaultMode,
  id = "cash-rounding",
): Effect.Effect<Model.PricingState, PricingError> =>
  Effect.gen(function* () {
    const total = yield* Ledger.grandTotal(state);
    const result = yield* round(total, increment, mode);

    if (Money.isZero(result.adjustment)) {
      return state;
    }

    return Model.PricingState.make({
      currency: state.currency,
      lines: state.lines,
      adjustments: state.adjustments,
      taxLines: state.taxLines,
      fees: state.fees,
      tips: state.tips,
      rounding: [...state.rounding, Model.RoundingLine.make({ id, amount: result.adjustment })],
      taxExemption: state.taxExemption,
      taxAudit: state.taxAudit,
    });
  });

export const roundForTender = (
  amount: Money.Money<string>,
  rules: ReadonlyArray<TenderRounding>,
  tender: string,
): Effect.Effect<CashRoundingResult, CashRoundingError> => {
  const matched = resolve(rules, tender);

  if (Option.isNone(matched)) {
    return Effect.gen(function* () {
      const zero = yield* Money.zero(amount.currency, amount.scale);

      return CashRoundingResult.make({
        original: amount,
        rounded: amount,
        adjustment: zero,
      });
    });
  }

  return round(amount, matched.value.increment, matched.value.mode ?? defaultMode);
};

export const applyForTender = (
  state: Model.PricingState,
  rules: ReadonlyArray<TenderRounding>,
  tender: string,
  id = "cash-rounding",
): Effect.Effect<Model.PricingState, PricingError> => {
  const matched = resolve(rules, tender);

  if (Option.isNone(matched)) {
    return Effect.succeed(state);
  }

  return apply(state, matched.value.increment, matched.value.mode ?? defaultMode, id);
};

export const applyTender = applyForTender;
