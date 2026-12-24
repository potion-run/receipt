// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import type { CurrencyMismatchError, InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Effect from "effect/Effect";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import { toRate, type PercentInput } from "./Spec.ts";

type FeeRule = (
  state: Model.PricingState,
) => Effect.Effect<Model.PricingState, CurrencyMismatchError | InvalidScaleError, never>;

const appendFee = (state: Model.PricingState, fee: Model.FeeLine): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines: state.taxLines,
    fees: [...state.fees, fee],
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const normalizeAmount = (
  state: Model.PricingState,
  amount: Money.Money<string>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(state.currency);

    return yield* Money.add(zero, amount);
  });

const feeBase = (
  state: Model.PricingState,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const gross = yield* Ledger.gross(state);
    const discounts = yield* Ledger.discounts(state);
    const net = yield* Money.subtract(gross, discounts);

    if (Money.isPositive(net)) {
      return net;
    }

    return yield* Money.zero(state.currency);
  });

export const fixed =
  (
    amount: Money.Money<string>,
    name = "Fee",
    isTaxable = false,
    isDiscountable = false,
    id = "fee-fixed",
  ): FeeRule =>
  (state) =>
    Effect.gen(function* () {
      const normalized = yield* normalizeAmount(state, amount);

      if (!Money.isPositive(normalized)) {
        return state;
      }

      return appendFee(
        state,
        Model.FeeLine.make({
          id,
          name,
          amount: normalized,
          isTaxable,
          isDiscountable,
        }),
      );
    });

export const percent =
  (
    value: PercentInput,
    name = "Fee",
    isTaxable = false,
    isDiscountable = false,
    id = "fee-percent",
  ): FeeRule =>
  (state) =>
    Effect.gen(function* () {
      const base = yield* feeBase(state);
      const amount = yield* Money.multiply(base, toRate(value));

      if (!Money.isPositive(amount)) {
        return state;
      }

      return appendFee(
        state,
        Model.FeeLine.make({
          id,
          name,
          amount,
          isTaxable,
          isDiscountable,
        }),
      );
    });

export const serviceCharge = (
  value: PercentInput,
  isTaxable = true,
  isDiscountable = false,
  name = "Service charge",
  id = "service-charge",
): FeeRule => percent(value, name, isTaxable, isDiscountable, id);

export const serviceChargeFixed = (
  amount: Money.Money<string>,
  isTaxable = true,
  isDiscountable = false,
  name = "Service charge",
  id = "service-charge-fixed",
): FeeRule => fixed(amount, name, isTaxable, isDiscountable, id);
