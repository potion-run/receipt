// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - FxSnapshot carries exact effect/Rational rates pinned by the workspace catalog
import * as CashRounding from "@recipt/core/CashRounding";
import type { PricingError } from "@recipt/core/Error";
import * as Exchange from "@recipt/core/Exchange";
import * as Fee from "@recipt/core/Fee";
import type * as Fx from "@recipt/core/Fx";
import * as Ledger from "@recipt/core/Ledger";
import * as Model from "@recipt/core/Model";
import * as Pipeline from "@recipt/core/Pipeline";
import * as PriceList from "@recipt/core/PriceList";
import * as ReceiptText from "@recipt/core/ReceiptText";
import * as Rule from "@recipt/core/Rule";
import * as ShiftReport from "@recipt/core/ShiftReport";
import * as Shipment from "@recipt/core/Shipment";
import * as Spec from "@recipt/core/Spec";
import * as Tax from "@recipt/core/Tax";
import * as Tender from "@recipt/core/Tender";
import * as Tip from "@recipt/core/Tip";
import * as TipPool from "@recipt/core/TipPool";
import * as Trace from "@recipt/core/Trace";
import type { InvalidAmountError, InvalidRatiosError } from "@recipt/money/Error";
import type * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

export type RestaurantPosError = PricingError | InvalidAmountError | InvalidRatiosError;

export type PercentInput = number | bigint | string;

export interface RestaurantPosOptions {
  readonly taxTable: Tax.TaxTable;
  readonly discounts?: ReadonlyArray<Spec.DiscountSpec>;
  readonly fees?: ReadonlyArray<Spec.FeeSpec>;
  readonly priceList?: PriceList.PriceList;
  readonly priceContext?: PriceList.PriceContext;
  readonly priceStrategy?: PriceList.PriceStrategy;
  readonly shipments?: ReadonlyArray<Shipment.Shipment>;
  readonly shippingCalculator?: Shipment.ShippingCalculator;
  readonly shipmentCalculator?: Shipment.ShippingCalculator;
  readonly shippingOptions?: Shipment.FeeOptions;
  readonly freeShippingThreshold?: Money.Money<string>;
  readonly freeShippingMode?: Shipment.ThresholdMode;
  readonly serviceChargePercent?: PercentInput;
  readonly serviceChargeTaxable?: boolean;
  readonly serviceChargeDiscountable?: boolean;
  readonly tipPercent?: PercentInput;
  readonly tipBase?: "pre-tax" | "post-tax";
  readonly fx?: Fx.FxSnapshot;
  readonly rounding?: ReadonlyArray<CashRounding.TenderRounding>;
  readonly tender?: string | ReadonlyArray<Tender.Tender>;
  readonly tenders?: ReadonlyArray<Tender.Tender>;
}

export interface RestaurantPosCheckoutResult {
  readonly receipt: Model.ReceiptSnapshot;
  readonly settlement: Tender.Settlement;
  readonly trace: ReadonlyArray<Trace.TraceEntry>;
  readonly hints: ReadonlyArray<string>;
}

const specLabel = (spec: Spec.RuleSpec): string =>
  Match.value(spec).pipe(
    Match.tag("fee-fixed", "fee-percent", (fee) => fee.name),
    Match.tag(
      "discount-percent",
      "discount-fixed",
      "discount-fixed-price",
      "discount-buy-x-get-y",
      "discount-tiered-volume",
      (discount) => discount.label,
    ),
    Match.exhaustive,
  );

const conditionCheck =
  (condition: Spec.ConditionSpec): Rule.EligibilityCheck<RestaurantPosError> =>
  (state) =>
    Effect.map(Spec.conditionMatches(condition, state), (matches) =>
      matches ? Trace.Eligible.make({}) : Trace.Ineligible.make({ reason: "Condition not met" }),
    );

const traceableSpec = (spec: Spec.RuleSpec): Rule.PricingRule<never, RestaurantPosError, never> => {
  const rule = Rule.fromSpec(spec);
  const metadata: Rule.RuleMetadata = { id: spec.id, label: specLabel(spec) };
  const condition = spec.condition;

  if (condition === undefined) {
    return Rule.whenEligible(metadata, () => Trace.Eligible.make({}), rule);
  }

  return Rule.whenEligible(metadata, conditionCheck(condition), rule);
};

const priceRules = (
  options: RestaurantPosOptions,
): ReadonlyArray<Rule.PricingRule<never, RestaurantPosError, never>> =>
  options.priceList === undefined
    ? []
    : [
        Rule.whenEligible(
          { id: options.priceList.id ?? "price-list", label: "Price list" },
          () => Trace.Eligible.make({}),
          PriceList.rule(
            options.priceList,
            options.priceContext ?? PriceList.PriceContext.make({}),
            options.priceStrategy ?? "lowest",
          ),
        ),
      ];

const freeShippingOptions = (options: RestaurantPosOptions): Shipment.FreeShippingOptions => {
  const base = options.shippingOptions ?? {};

  if (options.freeShippingMode === undefined) {
    return base;
  }

  return { ...base, mode: options.freeShippingMode };
};

const shippingRules = (
  options: RestaurantPosOptions,
): ReadonlyArray<Rule.PricingRule<never, RestaurantPosError, never>> => {
  const calculator = options.shippingCalculator ?? options.shipmentCalculator;

  const shipmentRules =
    options.shipments === undefined || calculator === undefined
      ? []
      : [
          Rule.whenEligible(
            { id: "shipping", label: "Shipping" },
            () => Trace.Eligible.make({}),
            Shipment.rule(options.shipments, calculator, options.shippingOptions),
          ),
        ];

  const freeShippingRules =
    options.freeShippingThreshold === undefined
      ? []
      : [Shipment.freeShipping(options.freeShippingThreshold, freeShippingOptions(options))];

  return Array.appendAll(shipmentRules, freeShippingRules);
};

const legacyTender = (options: RestaurantPosOptions): Option.Option<string> =>
  Predicate.isString(options.tender) ? Option.some(options.tender) : Option.none();

const configuredTenders = (options: RestaurantPosOptions): ReadonlyArray<Tender.Tender> => {
  if (options.tenders !== undefined) {
    return options.tenders;
  }

  if (options.tender !== undefined && !Predicate.isString(options.tender)) {
    return options.tender;
  }

  return [];
};

export const snapshot = (
  state: Model.PricingState,
  fx?: Fx.FxSnapshot,
): Effect.Effect<Model.ReceiptSnapshot, PricingError> =>
  Effect.gen(function* () {
    const totals = yield* Ledger.totals(state);

    const fields = {
      currency: state.currency,
      lines: state.lines,
      adjustments: state.adjustments,
      taxLines: state.taxLines,
      fees: state.fees,
      tips: state.tips,
      rounding: state.rounding,
      totals,
      taxExemption: state.taxExemption,
      taxAudit: state.taxAudit,
    };

    const receipt =
      fx === undefined
        ? Model.ReceiptSnapshot.make(fields)
        : Model.ReceiptSnapshot.make({ ...fields, fx });

    yield* Ledger.assertBalanced(receipt);

    return receipt;
  });

const stateFromReceipt = (receipt: Model.ReceiptSnapshot): Model.PricingState =>
  Model.PricingState.make({
    currency: receipt.currency,
    lines: receipt.lines,
    adjustments: receipt.adjustments,
    taxLines: receipt.taxLines,
    fees: receipt.fees,
    tips: receipt.tips,
    rounding: receipt.rounding,
    taxExemption: receipt.taxExemption,
    taxAudit: receipt.taxAudit,
  });

export const pipeline = (
  options: RestaurantPosOptions,
): Rule.PricingRule<never, RestaurantPosError, never> => {
  const discounts = Array.map(options.discounts ?? [], traceableSpec);
  const feeSpecs = Array.map(options.fees ?? [], traceableSpec);

  const serviceCharge =
    options.serviceChargePercent === undefined
      ? []
      : [
          Rule.whenEligible(
            { id: "service-charge", label: "Service charge" },
            () => Trace.Eligible.make({}),
            Fee.serviceCharge(
              options.serviceChargePercent,
              options.serviceChargeTaxable ?? true,
              options.serviceChargeDiscountable ?? false,
            ),
          ),
        ];

  const tax = Tax.rule(options.taxTable);

  const tip =
    options.tipPercent === undefined
      ? []
      : [
          Rule.whenEligible(
            { id: "tip", label: "Tip" },
            () => Trace.Eligible.make({}),
            Tip.percent(options.tipPercent, options.tipBase ?? "post-tax"),
          ),
        ];

  const rules: ReadonlyArray<Rule.PricingRule<never, RestaurantPosError, never>> = Array.appendAll(
    Array.appendAll(
      Array.appendAll(priceRules(options), discounts),
      Array.appendAll(serviceCharge, feeSpecs),
    ),
    Array.appendAll(shippingRules(options), Array.appendAll([tax], tip)),
  );

  return Rule.sequence(rules);
};

export const rule = pipeline;

const applyRounding = (
  state: Model.PricingState,
  options: RestaurantPosOptions,
): Effect.Effect<Model.PricingState, PricingError> => {
  const tender = legacyTender(options);

  if (options.rounding === undefined || Option.isNone(tender)) {
    return Effect.succeed(state);
  }

  return CashRounding.applyForTender(state, options.rounding, tender.value);
};

export const checkout = (
  state: Model.PricingState,
  options: RestaurantPosOptions,
): Effect.Effect<Model.ReceiptSnapshot, RestaurantPosError> =>
  Effect.gen(function* () {
    const evaluated = yield* Pipeline.evaluate(pipeline(options), state);
    const rounded = yield* applyRounding(evaluated, options);

    return yield* snapshot(rounded, options.fx);
  });

export const checkoutWithTrace = (
  state: Model.PricingState,
  options: RestaurantPosOptions,
): Effect.Effect<Trace.TracedReceipt, RestaurantPosError> =>
  Effect.gen(function* () {
    const traced = yield* Trace.evaluateWithTrace(pipeline(options), state, options.fx);
    const tender = legacyTender(options);

    if (options.rounding === undefined || Option.isNone(tender)) {
      yield* Ledger.assertBalanced(traced.receipt);

      return traced;
    }

    const rounded = yield* CashRounding.applyForTender(
      stateFromReceipt(traced.receipt),
      options.rounding,
      tender.value,
    );

    const receipt = yield* snapshot(rounded, options.fx);

    return Trace.TracedReceipt.make({
      receipt,
      trace: traced.trace,
      hints: traced.hints,
    });
  });

export const checkoutTraced = checkoutWithTrace;

export const settle = (
  source: Model.PricingState | Model.ReceiptSnapshot,
  tenders: ReadonlyArray<Tender.Tender>,
  options?: Tender.SettlementOptions,
): Effect.Effect<Tender.Settlement, Tender.SettlementError> =>
  Tender.settle(source, tenders, options);

export const checkoutWithSettlement = (
  state: Model.PricingState,
  options: RestaurantPosOptions,
): Effect.Effect<RestaurantPosCheckoutResult, RestaurantPosError> =>
  Effect.gen(function* () {
    const traced = yield* checkoutWithTrace(state, options);
    const legacy = legacyTender(options);

    const settlementOptions =
      options.rounding === undefined || Option.isSome(legacy)
        ? undefined
        : { rounding: options.rounding };

    const settlement = yield* Tender.settle(
      traced.receipt,
      configuredTenders(options),
      settlementOptions,
    );

    return {
      receipt: traced.receipt,
      settlement,
      trace: traced.trace,
      hints: traced.hints,
    };
  });

export const checkoutWithTenders = checkoutWithSettlement;

export type ReceiptRenderOptions = ReceiptText.RenderOptions;

export type ExchangeInput = Exchange.ExchangeInput;

export type ExchangeOptions = Exchange.ExchangeOptions;

export type ExchangeResult = Exchange.ExchangeResult;

export const exchange = Exchange.evaluateExchange;

export const evaluateExchange = Exchange.evaluateExchange;

export const renderReceipt = ReceiptText.render;

export const renderReceiptText = ReceiptText.render;

export const receiptText = ReceiptText.render;

export const summarizeShift = ShiftReport.summarize;

export const shiftReport = ShiftReport.summarize;

export const distributeTips = TipPool.distribute;

export const tipPool = TipPool.distribute;
