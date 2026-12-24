import type { PricingError } from "@recipt/core/Error";
import * as Ledger from "@recipt/core/Ledger";
import * as Model from "@recipt/core/Model";
import * as Pipeline from "@recipt/core/Pipeline";
import * as Rule from "@recipt/core/Rule";
import type * as Spec from "@recipt/core/Spec";
import * as Tax from "@recipt/core/Tax";
import type { InvalidAmountError, InvalidRatiosError } from "@recipt/money/Error";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";

export type EcommerceError = PricingError | InvalidAmountError | InvalidRatiosError;

export interface EcommerceOptions {
  readonly taxTable: Tax.TaxTable;
  readonly discounts?: ReadonlyArray<Spec.DiscountSpec>;
  readonly fees?: ReadonlyArray<Spec.FeeSpec>;
}

export const snapshot = (
  state: Model.PricingState,
): Effect.Effect<Model.ReceiptSnapshot, PricingError> =>
  Effect.gen(function* () {
    const totals = yield* Ledger.totals(state);

    const receipt = Model.ReceiptSnapshot.make({
      currency: state.currency,
      lines: state.lines,
      adjustments: state.adjustments,
      taxLines: state.taxLines,
      fees: state.fees,
      tips: state.tips,
      rounding: state.rounding,
      totals,
    });

    yield* Ledger.assertBalanced(receipt);

    return receipt;
  });

export const pipeline = (
  options: EcommerceOptions,
): Rule.PricingRule<never, EcommerceError, never> => {
  const discounts = Array.map(options.discounts ?? [], (spec) => Rule.fromSpec(spec));
  const fees = Array.map(options.fees ?? [], (spec) => Rule.fromSpec(spec));
  const tax = Tax.rule(options.taxTable);

  return Rule.sequence(Array.appendAll(Array.appendAll(discounts, fees), [tax]));
};

export const rule = pipeline;

export const checkout = (
  state: Model.PricingState,
  options: EcommerceOptions,
): Effect.Effect<Model.ReceiptSnapshot, EcommerceError> =>
  Effect.gen(function* () {
    const evaluated = yield* Pipeline.evaluate(pipeline(options), state);

    return yield* snapshot(evaluated);
  });
