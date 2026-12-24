import * as CashRounding from "@recipt/core/CashRounding";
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

export type RetailPosError = PricingError | InvalidAmountError | InvalidRatiosError;

export interface RetailPosOptions {
  readonly taxTable: Tax.TaxTable;
  readonly discounts?: ReadonlyArray<Spec.DiscountSpec>;
  readonly fees?: ReadonlyArray<Spec.FeeSpec>;
  readonly rounding?: ReadonlyArray<CashRounding.TenderRounding>;
  readonly tender?: string;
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
  options: RetailPosOptions,
): Rule.PricingRule<never, RetailPosError, never> => {
  const discounts = Array.map(options.discounts ?? [], (spec) => Rule.fromSpec(spec));
  const fees = Array.map(options.fees ?? [], (spec) => Rule.fromSpec(spec));
  const tax = Tax.rule(options.taxTable);

  return Rule.sequence(Array.appendAll(Array.appendAll(discounts, fees), [tax]));
};

export const rule = pipeline;

export const checkout = (
  state: Model.PricingState,
  options: RetailPosOptions,
): Effect.Effect<Model.ReceiptSnapshot, RetailPosError> =>
  Effect.gen(function* () {
    const evaluated = yield* Pipeline.evaluate(pipeline(options), state);

    if (options.rounding === undefined || options.tender === undefined) {
      return yield* snapshot(evaluated);
    }

    const rounded = yield* CashRounding.applyForTender(evaluated, options.rounding, options.tender);

    return yield* snapshot(rounded);
  });
