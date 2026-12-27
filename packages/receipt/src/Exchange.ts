import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact restocking fee arithmetic
import type { InvalidRatiosError } from "./money/Error.ts";
import * as Money from "./money/Money.ts";
import * as Refund from "./Refund.ts";
import { PercentSchema, toRate, type PercentInput } from "./Spec.ts";

export const FixedRestockingFee = Schema.TaggedStruct("fixed", {
  amount: Money.Schema,
  isTaxable: Schema.Boolean,
});

export type FixedRestockingFee = typeof FixedRestockingFee.Type;

export const PercentRestockingFee = Schema.TaggedStruct("percent", {
  percent: PercentSchema,
  isTaxable: Schema.Boolean,
});

export type PercentRestockingFee = typeof PercentRestockingFee.Type;

export const RestockingFee = Schema.Union([FixedRestockingFee, PercentRestockingFee]);

export type RestockingFee = typeof RestockingFee.Type;

export const fixed = (amount: Money.Money<string>, isTaxable = false): FixedRestockingFee =>
  FixedRestockingFee.make({ amount, isTaxable });

export const percent = (value: number, isTaxable = false): PercentRestockingFee =>
  PercentRestockingFee.make({ percent: value, isTaxable });

export class ExchangeResult extends Schema.Class<ExchangeResult, { readonly brand: unique symbol }>(
  "ExchangeResult",
)({
  returnedCredit: Money.Schema,
  restockingFee: Money.Schema,
  replacementTotal: Money.Schema,
  netBalanceDue: Money.Schema,
  netRefundDue: Money.Schema,
  storeCreditIssued: Money.Schema,
}) {}

export interface ExchangeDetails {
  readonly taxPercent?: PercentInput;
  readonly issueStoreCredit?: boolean;
}

export interface ExchangeOptions extends ExchangeDetails {
  readonly restockingFee?: RestockingFee;
}

export interface ExchangeRequest extends ExchangeOptions {
  readonly returnedCredit: Money.Money<string>;
  readonly replacementTotal: Money.Money<string>;
}

export interface ReceiptExchangeRequest extends ExchangeOptions {
  readonly returned: Model.PricingState | Model.ReceiptSnapshot;
  readonly returnedLineIds: ReadonlyArray<string>;
  readonly replacement: Model.PricingState | Model.ReceiptSnapshot;
}

export type ExchangeInput = ExchangeRequest | ReceiptExchangeRequest;

export type ExchangeError = PricingError | InvalidRatiosError;

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const nonNegative = (
  field: string,
  amount: Money.Money<string>,
): Effect.Effect<Money.Money<string>, InvalidPricingStateError> =>
  Money.isNegative(amount)
    ? Effect.fail(invalid(field, `${field} must be non-negative`))
    : Effect.succeed(amount);

const baseRestockingFee = (
  returnedCredit: Money.Money<string>,
  fee: RestockingFee,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    if (Predicate.isTagged(fee, "fixed")) {
      if (Money.isNegative(fee.amount)) {
        return yield* invalid("restockingFee.amount", "Restocking fee must be non-negative");
      }

      const zero = yield* Money.zero(returnedCredit.currency, returnedCredit.scale);

      return yield* Money.add(zero, fee.amount);
    }

    if (!Number.isFinite(fee.percent) || fee.percent < 0) {
      return yield* invalid("restockingFee.percent", "Restocking fee percent must be non-negative");
    }

    return yield* Money.multiply(returnedCredit, toRate(fee.percent));
  });

const restockingFeeFor = (
  returnedCredit: Money.Money<string>,
  fee?: RestockingFee,
  taxPercent?: PercentInput,
): Effect.Effect<Money.Money<string>, ExchangeError> =>
  Effect.gen(function* () {
    if (fee === undefined) {
      return yield* Money.zero(returnedCredit.currency, returnedCredit.scale);
    }

    const base = yield* baseRestockingFee(returnedCredit, fee);

    if (!fee.isTaxable || taxPercent === undefined) {
      return base;
    }

    if (Predicate.isNumber(taxPercent) && !Number.isFinite(taxPercent)) {
      return yield* invalid("taxPercent", "Tax percent must be finite");
    }

    const rate = toRate(taxPercent);

    if (Rational.isNegative(rate)) {
      return yield* invalid("taxPercent", "Tax percent must be non-negative");
    }

    const tax = yield* Money.multiply(base, rate);

    return yield* Money.add(base, tax);
  });

const settleExchange = (
  rawReturnedCredit: Money.Money<string>,
  rawReplacementTotal: Money.Money<string>,
  options: ExchangeOptions,
): Effect.Effect<ExchangeResult, ExchangeError> =>
  Effect.gen(function* () {
    const returnedCredit = yield* nonNegative("returnedCredit", rawReturnedCredit);
    const replacementTotal = yield* nonNegative("replacementTotal", rawReplacementTotal);
    const fee = yield* restockingFeeFor(returnedCredit, options.restockingFee, options.taxPercent);
    const netCredit = yield* Money.subtract(returnedCredit, fee);
    const difference = yield* Money.subtract(replacementTotal, netCredit);
    const zero = yield* Money.zero(returnedCredit.currency, difference.scale);
    const netBalanceDue = Money.isPositive(difference) ? difference : zero;
    const netRefundDue = Money.isNegative(difference) ? Money.negate(difference) : zero;
    const storeCreditIssued = options.issueStoreCredit === true ? netRefundDue : zero;

    return ExchangeResult.make({
      returnedCredit,
      restockingFee: fee,
      replacementTotal,
      netBalanceDue,
      netRefundDue,
      storeCreditIssued,
    });
  });

const evaluateReceiptRequest = (
  input: ReceiptExchangeRequest,
): Effect.Effect<ExchangeResult, ExchangeError> =>
  Effect.gen(function* () {
    const refund = yield* Refund.lines(input.returned, input.returnedLineIds);

    const replacementTotal = Schema.is(Model.ReceiptSnapshot)(input.replacement)
      ? input.replacement.totals.grandTotal
      : yield* Ledger.grandTotal(input.replacement);

    return yield* settleExchange(refund.amount, replacementTotal, input);
  });

const isExchangeRequestInput = (
  value: ExchangeInput | Money.Money<string>,
): value is ExchangeRequest => Predicate.hasProperty(value, "returnedCredit");

const isReceiptExchangeInput = (
  value: ExchangeInput | Money.Money<string>,
): value is ReceiptExchangeRequest => Predicate.hasProperty(value, "returned");

const detailsOptions = (details?: ExchangeDetails): ExchangeOptions => {
  if (details === undefined) {
    return {};
  }

  const taxPercentProps =
    details.taxPercent === undefined ? {} : { taxPercent: details.taxPercent };

  const issueStoreCreditProps =
    details.issueStoreCredit === undefined ? {} : { issueStoreCredit: details.issueStoreCredit };

  return { ...taxPercentProps, ...issueStoreCreditProps };
};

const resolvePositionalOptions = (
  third?: RestockingFee | ExchangeOptions,
  fourth?: ExchangeDetails,
): ExchangeOptions => {
  if (third !== undefined && Schema.is(RestockingFee)(third)) {
    return { restockingFee: third, ...detailsOptions(fourth) };
  }

  if (third !== undefined) {
    return third;
  }

  return detailsOptions(fourth);
};

export function evaluateExchange(
  input: ExchangeInput,
): Effect.Effect<ExchangeResult, ExchangeError>;
export function evaluateExchange(
  returnedCredit: Money.Money<string>,
  replacementTotal: Money.Money<string>,
  restockingFee?: RestockingFee,
  details?: ExchangeDetails,
): Effect.Effect<ExchangeResult, ExchangeError>;
export function evaluateExchange(
  returnedCredit: Money.Money<string>,
  replacementTotal: Money.Money<string>,
  options?: ExchangeOptions,
): Effect.Effect<ExchangeResult, ExchangeError>;
export function evaluateExchange(
  first: ExchangeInput | Money.Money<string>,
  second?: Money.Money<string>,
  third?: RestockingFee | ExchangeOptions,
  fourth?: ExchangeDetails,
): Effect.Effect<ExchangeResult, ExchangeError> {
  if (second === undefined) {
    if (isExchangeRequestInput(first)) {
      return settleExchange(first.returnedCredit, first.replacementTotal, first);
    }

    if (isReceiptExchangeInput(first)) {
      return evaluateReceiptRequest(first);
    }

    return Effect.fail(invalid("exchange", "A replacement total is required"));
  }

  if (isExchangeRequestInput(first)) {
    return settleExchange(first.returnedCredit, first.replacementTotal, first);
  }

  if (isReceiptExchangeInput(first)) {
    return evaluateReceiptRequest(first);
  }

  return settleExchange(first, second, resolvePositionalOptions(third, fourth));
}
