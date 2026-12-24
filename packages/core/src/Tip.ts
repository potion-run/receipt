// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import type { CurrencyMismatchError, InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Effect from "effect/Effect";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import { toRate, type PercentInput } from "./Spec.ts";

type TipBase = "pre-tax" | "post-tax";

type TipRule = (
  state: Model.PricingState,
) => Effect.Effect<Model.PricingState, CurrencyMismatchError | InvalidScaleError, never>;

type BaseError = CurrencyMismatchError | InvalidScaleError;

const appendTip = (state: Model.PricingState, tip: Model.TipLine): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines: state.taxLines,
    fees: state.fees,
    tips: [...state.tips, tip],
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const normalizeAmount = (
  state: Model.PricingState,
  amount: Money.Money<string>,
): Effect.Effect<Money.Money<string>, BaseError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(state.currency);

    return yield* Money.add(zero, amount);
  });

export const preTaxBase = (
  state: Model.PricingState,
): Effect.Effect<Money.Money<string>, BaseError> =>
  Effect.gen(function* () {
    const gross = yield* Ledger.gross(state);
    const discounts = yield* Ledger.discounts(state);
    const fees = yield* Ledger.fees(state);
    const afterDiscounts = yield* Money.subtract(gross, discounts);

    return yield* Money.add(afterDiscounts, fees);
  });

export const postTaxBase = (
  state: Model.PricingState,
): Effect.Effect<Money.Money<string>, BaseError> =>
  Effect.gen(function* () {
    const preTax = yield* preTaxBase(state);
    const tax = yield* Ledger.tax(state);
    const rounding = yield* Ledger.rounding(state);
    const withTax = yield* Money.add(preTax, tax);

    return yield* Money.add(withTax, rounding);
  });

export const suggestPreTax = (
  state: Model.PricingState,
  percent: PercentInput,
): Effect.Effect<Money.Money<string>, BaseError> =>
  Effect.gen(function* () {
    const base = yield* preTaxBase(state);

    return yield* Money.multiply(base, toRate(percent));
  });

export const suggestPostTax = (
  state: Model.PricingState,
  percent: PercentInput,
): Effect.Effect<Money.Money<string>, BaseError> =>
  Effect.gen(function* () {
    const base = yield* postTaxBase(state);

    return yield* Money.multiply(base, toRate(percent));
  });

export const fixed =
  (amount: Money.Money<string>, id = "tip-fixed"): TipRule =>
  (state) =>
    Effect.gen(function* () {
      const normalized = yield* normalizeAmount(state, amount);

      if (!Money.isPositive(normalized)) {
        return state;
      }

      return appendTip(state, Model.TipLine.make({ id, amount: normalized }));
    });

export const percent =
  (value: PercentInput, base: TipBase = "pre-tax", id = "tip-percent"): TipRule =>
  (state) =>
    Effect.gen(function* () {
      const amount =
        base === "post-tax"
          ? yield* suggestPostTax(state, value)
          : yield* suggestPreTax(state, value);

      if (!Money.isPositive(amount)) {
        return state;
      }

      return appendTip(state, Model.TipLine.make({ id, amount }));
    });

export const preTaxPercent = (value: PercentInput, id = "tip-pre-tax-percent"): TipRule =>
  percent(value, "pre-tax", id);

export const postTaxPercent = (value: PercentInput, id = "tip-post-tax-percent"): TipRule =>
  percent(value, "post-tax", id);
