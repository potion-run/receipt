import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - FxSnapshot carries exact effect/Rational rates pinned by the workspace catalog
import * as CashRounding from "../CashRounding.ts";
import type { PricingError } from "../Error.ts";
import * as Exchange from "../Exchange.ts";
import type * as Fx from "../Fx.ts";
import * as Ledger from "../Ledger.ts";
import * as Model from "../Model.ts";
import type { InvalidAmountError, InvalidRatiosError } from "../money/Error.ts";
import type * as Money from "../money/Money.ts";
import * as Pipeline from "../Pipeline.ts";
import * as PriceList from "../PriceList.ts";
import * as ReceiptText from "../ReceiptText.ts";
import * as Rule from "../Rule.ts";
import type { TaxResolver } from "../Service.ts";
import * as ShiftReport from "../ShiftReport.ts";
import * as Shipment from "../Shipment.ts";
import * as Spec from "../Spec.ts";
import * as Tax from "../Tax.ts";
import * as Tender from "../Tender.ts";
import * as Trace from "../Trace.ts";

export type RetailPosError = PricingError | InvalidAmountError | InvalidRatiosError;

export interface RetailPosOptions {
  readonly taxTable: Tax.TaxTable;
  readonly taxOptions?: Tax.TaxRuleOptions;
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
  readonly fx?: Fx.FxSnapshot;
  readonly rounding?: ReadonlyArray<CashRounding.TenderRounding>;
  readonly tender?: string | ReadonlyArray<Tender.Tender>;
  readonly tenders?: ReadonlyArray<Tender.Tender>;
}

type RetailPosCommonOptions = Omit<RetailPosOptions, "taxTable" | "taxOptions">;

export interface RetailPosResolverOptions extends RetailPosCommonOptions {
  readonly taxOptions?: Tax.TaxResolverRuleOptions;
}

export interface RetailPosCheckoutResult {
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
  (condition: Spec.ConditionSpec): Rule.EligibilityCheck<RetailPosError> =>
  (state) =>
    Effect.map(Spec.conditionMatches(condition, state), (matches) =>
      matches ? Trace.Eligible.make({}) : Trace.Ineligible.make({ reason: "Condition not met" }),
    );

const traceableSpec = (spec: Spec.RuleSpec): Rule.PricingRule<never, RetailPosError, never> => {
  const rule = Rule.fromSpec(spec);
  const metadata: Rule.RuleMetadata = { id: spec.id, label: specLabel(spec) };
  const condition = spec.condition;

  if (condition === undefined) {
    return Rule.whenEligible(metadata, () => Trace.Eligible.make({}), rule);
  }

  return Rule.whenEligible(metadata, conditionCheck(condition), rule);
};

const priceRules = (
  options: RetailPosCommonOptions,
): ReadonlyArray<Rule.PricingRule<never, RetailPosError, never>> =>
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

const freeShippingOptions = (options: RetailPosCommonOptions): Shipment.FreeShippingOptions => {
  const base = options.shippingOptions ?? {};

  if (options.freeShippingMode === undefined) {
    return base;
  }

  return { ...base, mode: options.freeShippingMode };
};

const shippingRules = (
  options: RetailPosCommonOptions,
): ReadonlyArray<Rule.PricingRule<never, RetailPosError, never>> => {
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

const legacyTender = (options: RetailPosCommonOptions): Option.Option<string> =>
  Predicate.isString(options.tender) ? Option.some(options.tender) : Option.none();

const configuredTenders = (options: RetailPosCommonOptions): ReadonlyArray<Tender.Tender> => {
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

const hasTaxTable = (
  options: RetailPosOptions | RetailPosResolverOptions,
): options is RetailPosOptions => "taxTable" in options;

const buildPipeline = (
  options: RetailPosOptions | RetailPosResolverOptions,
): Rule.PricingRule<never, RetailPosError, TaxResolver> => {
  const discounts = Array.map(options.discounts ?? [], traceableSpec);
  const fees = Array.map(options.fees ?? [], traceableSpec);

  const tax = hasTaxTable(options)
    ? Tax.rule(options.taxTable, options.taxOptions)
    : Tax.fromResolverWith(options.taxOptions);

  const rules: ReadonlyArray<Rule.PricingRule<never, RetailPosError, TaxResolver>> =
    Array.appendAll(
      Array.appendAll(Array.appendAll(priceRules(options), discounts), shippingRules(options)),
      Array.appendAll(fees, [tax]),
    );

  return Rule.sequence(rules);
};

export function pipeline(options: RetailPosOptions): Rule.PricingRule<never, RetailPosError, never>;
export function pipeline(
  options: RetailPosResolverOptions,
): Rule.PricingRule<never, RetailPosError, TaxResolver>;
export function pipeline(
  options: RetailPosOptions | RetailPosResolverOptions,
):
  | Rule.PricingRule<never, RetailPosError, never>
  | Rule.PricingRule<never, RetailPosError, TaxResolver> {
  return buildPipeline(options);
}

export const rule = pipeline;

export const pipelineWithResolver = pipeline;

const applyRounding = (
  state: Model.PricingState,
  options: RetailPosCommonOptions,
): Effect.Effect<Model.PricingState, PricingError> => {
  const tender = legacyTender(options);

  if (options.rounding === undefined || Option.isNone(tender)) {
    return Effect.succeed(state);
  }

  return CashRounding.applyForTender(state, options.rounding, tender.value);
};

const checkoutReceipt = (
  state: Model.PricingState,
  options: RetailPosOptions | RetailPosResolverOptions,
): Effect.Effect<Model.ReceiptSnapshot, RetailPosError, TaxResolver> =>
  Effect.gen(function* () {
    const evaluated = yield* Pipeline.evaluate(buildPipeline(options), state);
    const rounded = yield* applyRounding(evaluated, options);

    return yield* snapshot(rounded, options.fx);
  });

export function checkout(
  state: Model.PricingState,
  options: RetailPosOptions,
): Effect.Effect<Model.ReceiptSnapshot, RetailPosError>;
export function checkout(
  state: Model.PricingState,
  options: RetailPosResolverOptions,
): Effect.Effect<Model.ReceiptSnapshot, RetailPosError, TaxResolver>;
export function checkout(
  state: Model.PricingState,
  options: RetailPosOptions | RetailPosResolverOptions,
):
  | Effect.Effect<Model.ReceiptSnapshot, RetailPosError>
  | Effect.Effect<Model.ReceiptSnapshot, RetailPosError, TaxResolver> {
  return checkoutReceipt(state, options);
}

export const checkoutWithResolver = checkout;

const traceReceipt = (
  state: Model.PricingState,
  options: RetailPosOptions | RetailPosResolverOptions,
): Effect.Effect<Trace.TracedReceipt, RetailPosError, TaxResolver> =>
  Effect.gen(function* () {
    const traced = yield* Trace.evaluateWithTrace(buildPipeline(options), state, options.fx);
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

export function checkoutWithTrace(
  state: Model.PricingState,
  options: RetailPosOptions,
): Effect.Effect<Trace.TracedReceipt, RetailPosError>;
export function checkoutWithTrace(
  state: Model.PricingState,
  options: RetailPosResolverOptions,
): Effect.Effect<Trace.TracedReceipt, RetailPosError, TaxResolver>;
export function checkoutWithTrace(
  state: Model.PricingState,
  options: RetailPosOptions | RetailPosResolverOptions,
):
  | Effect.Effect<Trace.TracedReceipt, RetailPosError>
  | Effect.Effect<Trace.TracedReceipt, RetailPosError, TaxResolver> {
  return traceReceipt(state, options);
}

export const checkoutTraced = checkoutWithTrace;

export const checkoutWithTraceWithResolver = checkoutWithTrace;

export const settle = (
  source: Model.PricingState | Model.ReceiptSnapshot,
  tenders: ReadonlyArray<Tender.Tender>,
  options?: Tender.SettlementOptions,
): Effect.Effect<Tender.Settlement, Tender.SettlementError> =>
  Tender.settle(source, tenders, options);

const checkoutSettlement = (
  state: Model.PricingState,
  options: RetailPosOptions | RetailPosResolverOptions,
): Effect.Effect<RetailPosCheckoutResult, RetailPosError, TaxResolver> =>
  Effect.gen(function* () {
    const traced = yield* traceReceipt(state, options);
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

export function checkoutWithSettlement(
  state: Model.PricingState,
  options: RetailPosOptions,
): Effect.Effect<RetailPosCheckoutResult, RetailPosError>;
export function checkoutWithSettlement(
  state: Model.PricingState,
  options: RetailPosResolverOptions,
): Effect.Effect<RetailPosCheckoutResult, RetailPosError, TaxResolver>;
export function checkoutWithSettlement(
  state: Model.PricingState,
  options: RetailPosOptions | RetailPosResolverOptions,
):
  | Effect.Effect<RetailPosCheckoutResult, RetailPosError>
  | Effect.Effect<RetailPosCheckoutResult, RetailPosError, TaxResolver> {
  return checkoutSettlement(state, options);
}

export const checkoutWithTenders = checkoutWithSettlement;

export const checkoutWithSettlementWithResolver = checkoutWithSettlement;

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
