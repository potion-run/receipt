import type { CurrencyMismatchError, InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Model from "./Model.ts";

export const DepositKind = Schema.Literals(["bottle", "container", "eco"]);

export type DepositKind = typeof DepositKind.Type;

export class DepositSpec extends Schema.Class<DepositSpec, { readonly brand: unique symbol }>(
  "DepositSpec",
)({
  id: Schema.String,
  name: Schema.String,
  kind: DepositKind,
  amount: Money.Schema,
  sku: Schema.optionalKey(Schema.String),
  tag: Schema.optionalKey(Schema.String),
  isTaxable: Schema.optionalKey(Schema.Boolean),
  refundable: Schema.optionalKey(Schema.Boolean),
}) {}

export type DepositError = CurrencyMismatchError | InvalidScaleError;

const updateFees = (
  state: Model.PricingState,
  fees: ReadonlyArray<Model.FeeLine>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines: state.taxLines,
    fees,
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const matchesLine = (spec: DepositSpec, line: Model.LineItem): boolean => {
  if (spec.sku !== undefined && line.sku !== spec.sku) {
    return false;
  }

  if (spec.tag !== undefined && !(line.tags?.includes(spec.tag) ?? false)) {
    return false;
  }

  return true;
};

const feeId = (spec: DepositSpec, line: Model.LineItem): string => `${spec.id}:${line.id}`;

const applyToState = (
  state: Model.PricingState,
  spec: DepositSpec,
): Effect.Effect<Model.PricingState, DepositError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(state.currency, spec.amount.scale);
    const normalized = yield* Money.add(zero, spec.amount);

    if (!Money.isPositive(normalized)) {
      return state;
    }

    const lines = Array.filter(state.lines, (line) => matchesLine(spec, line));

    const additions = yield* Effect.forEach(
      lines,
      (line) =>
        Effect.gen(function* () {
          const amount = yield* Money.multiply(normalized, line.quantity.value);

          if (!Money.isPositive(amount)) {
            return [];
          }

          const id = feeId(spec, line);

          if (Array.some(state.fees, (fee) => fee.id === id)) {
            return [];
          }

          return [
            Model.FeeLine.make({
              id,
              name: spec.name,
              amount,
              isTaxable: spec.isTaxable ?? false,
              isDiscountable: false,
            }),
          ];
        }),
      { concurrency: 1 },
    );

    const fees = Array.flatten(additions);

    return fees.length === 0 ? state : updateFees(state, [...state.fees, ...fees]);
  });

export const apply: {
  (state: Model.PricingState, spec: DepositSpec): Effect.Effect<Model.PricingState, DepositError>;
  (
    spec: DepositSpec,
  ): (state: Model.PricingState) => Effect.Effect<Model.PricingState, DepositError>;
} = dual(2, applyToState);

const refundToState = (
  state: Model.PricingState,
  spec: DepositSpec,
): Effect.Effect<Model.PricingState, DepositError> =>
  Effect.gen(function* () {
    if (spec.refundable === false) {
      return state;
    }

    const prefix = `${spec.id}:`;

    const deposits = Array.filter(
      state.fees,
      (fee) => fee.id === spec.id || Str.startsWith(prefix)(fee.id),
    );

    if (deposits.length === 0) {
      return state;
    }

    const credits = yield* Effect.forEach(
      deposits,
      (fee) => {
        const refundId = `refund:${fee.id}`;

        if (Array.some(state.fees, (existing) => existing.id === refundId)) {
          return Effect.succeed([]);
        }

        return Effect.succeed([
          Model.FeeLine.make({
            id: refundId,
            name: `${fee.name} refund`,
            amount: Money.negate(fee.amount),
            isTaxable: fee.isTaxable,
            isDiscountable: false,
          }),
        ]);
      },
      { concurrency: 1 },
    );

    const refunds = Array.flatten(credits);

    return refunds.length === 0 ? state : updateFees(state, [...state.fees, ...refunds]);
  });

export const refund: {
  (state: Model.PricingState, spec: DepositSpec): Effect.Effect<Model.PricingState, DepositError>;
  (
    spec: DepositSpec,
  ): (state: Model.PricingState) => Effect.Effect<Model.PricingState, DepositError>;
} = dual(2, refundToState);
