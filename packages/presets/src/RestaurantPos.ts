import * as CashRounding from "@recipt/core/CashRounding";
import type { PricingError } from "@recipt/core/Error";
import * as Fee from "@recipt/core/Fee";
import * as Ledger from "@recipt/core/Ledger";
import * as Model from "@recipt/core/Model";
import * as Pipeline from "@recipt/core/Pipeline";
import * as Rule from "@recipt/core/Rule";
import type * as Spec from "@recipt/core/Spec";
import * as Tax from "@recipt/core/Tax";
import * as Tip from "@recipt/core/Tip";
import type { InvalidAmountError, InvalidRatiosError } from "@recipt/money/Error";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";

export type RestaurantPosError = PricingError | InvalidAmountError | InvalidRatiosError;

export type PercentInput = number | bigint | string;

export interface RestaurantPosOptions {
  readonly taxTable: Tax.TaxTable;
  readonly discounts?: ReadonlyArray<Spec.DiscountSpec>;
  readonly fees?: ReadonlyArray<Spec.FeeSpec>;
  readonly serviceChargePercent?: PercentInput;
  readonly serviceChargeTaxable?: boolean;
  readonly serviceChargeDiscountable?: boolean;
  readonly tipPercent?: PercentInput;
  readonly tipBase?: "pre-tax" | "post-tax";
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
  options: RestaurantPosOptions,
): Rule.PricingRule<never, RestaurantPosError, never> => {
  const discounts = Array.map(options.discounts ?? [], (spec) => Rule.fromSpec(spec));
  const feeSpecs = Array.map(options.fees ?? [], (spec) => Rule.fromSpec(spec));

  const serviceCharge =
    options.serviceChargePercent === undefined
      ? []
      : [
          Fee.serviceCharge(
            options.serviceChargePercent,
            options.serviceChargeTaxable ?? true,
            options.serviceChargeDiscountable ?? false,
          ),
        ];

  const tax = Tax.rule(options.taxTable);

  const tip =
    options.tipPercent === undefined
      ? []
      : [Tip.percent(options.tipPercent, options.tipBase ?? "post-tax")];

  const rules: ReadonlyArray<Rule.PricingRule<never, RestaurantPosError, never>> = Array.appendAll(
    Array.appendAll(Array.appendAll(discounts, serviceCharge), feeSpecs),
    Array.appendAll([tax], tip),
  );

  return Rule.sequence(rules);
};

export const rule = pipeline;

export const checkout = (
  state: Model.PricingState,
  options: RestaurantPosOptions,
): Effect.Effect<Model.ReceiptSnapshot, RestaurantPosError> =>
  Effect.gen(function* () {
    const evaluated = yield* Pipeline.evaluate(pipeline(options), state);

    if (options.rounding === undefined || options.tender === undefined) {
      return yield* snapshot(evaluated);
    }

    const rounded = yield* CashRounding.applyForTender(evaluated, options.rounding, options.tender);

    return yield* snapshot(rounded);
  });
