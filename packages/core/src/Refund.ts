// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact refund arithmetic
import * as AllocateApi from "@recipt/money/Allocate";
import type { RemainderStrategy } from "@recipt/money/Allocate";
import type * as Currency from "@recipt/money/Currency";
import type {
  CurrencyMismatchError,
  InvalidRatiosError,
  InvalidScaleError,
} from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import type * as Model from "./Model.ts";
import type * as Split from "./Split.ts";

export type RefundError = PricingError | InvalidRatiosError;

export class RefundLine extends Schema.Class<RefundLine, { readonly brand: unique symbol }>(
  "RefundLine",
)({
  lineId: Schema.String,
  gross: Money.Schema,
  discounts: Money.Schema,
  fees: Money.Schema,
  tax: Money.Schema,
  rounding: Money.Schema,
  tip: Money.Schema,
  amount: Money.Schema,
}) {}

export class Refund extends Schema.Class<Refund, { readonly brand: unique symbol }>("Refund")({
  id: Schema.String,
  lines: Schema.Array(RefundLine),
  amount: Money.Schema,
}) {}

interface LineAccounting {
  readonly lineId: string;
  readonly gross: Money.Money<string>;
  readonly discounts: Money.Money<string>;
  readonly fees: Money.Money<string>;
  readonly tax: Money.Money<string>;
  readonly rounding: Money.Money<string>;
  readonly tip: Money.Money<string>;
  readonly amount: Money.Money<string>;
}

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const sumMoney = (
  zero: Money.Money<string>,
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.reduce(
    amounts,
    () => zero,
    (total, amount) => Money.add(total, amount),
  );

const lineWeights = (
  currency: Currency.Currency<string>,
  grosses: ReadonlyArray<Money.Money<string>>,
): ReadonlyArray<bigint> => {
  const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

  const weights = Array.map(
    grosses,
    (gross) => Money.abs(gross).amount * currency.base ** BigInt(maxScale - gross.scale),
  );

  return Array.some(weights, (weight) => weight > 0n) ? weights : Array.map(grosses, () => 1n);
};

const taxBelongsToLine = (taxLine: Model.TaxLine, line: Model.LineItem): boolean =>
  taxLine.id === line.id || Str.startsWith(`${line.id}:`)(taxLine.id);

const lineAccounting = (
  state: Split.CheckState,
  strategy: RemainderStrategy,
): Effect.Effect<ReadonlyArray<LineAccounting>, RefundError> =>
  Effect.gen(function* () {
    if (state.lines.length === 0) {
      return [];
    }

    const zero = yield* Money.zero(state.currency);

    const rawGrosses = yield* Effect.forEach(state.lines, (line) => Ledger.lineGross(line), {
      concurrency: 1,
    });

    const grosses = yield* Effect.forEach(rawGrosses, (gross) => Money.add(zero, gross), {
      concurrency: 1,
    });

    const weights = lineWeights(state.currency, grosses);

    const orderAdjustments = Array.filter(
      state.adjustments,
      (adjustment) =>
        adjustment.lineId === undefined ||
        !Array.some(state.lines, (line) => line.id === adjustment.lineId),
    );

    const orderAdjustmentTotal = yield* sumMoney(
      zero,
      Array.map(orderAdjustments, (adjustment) => adjustment.amount),
    );

    const orderAdjustmentShares = yield* AllocateApi.allocate(
      orderAdjustmentTotal,
      weights,
      strategy,
    );

    const feeTotal = yield* Ledger.fees(state);
    const feeShares = yield* AllocateApi.allocate(feeTotal, weights, strategy);

    const tipTotal = yield* Ledger.tip(state);
    const tipShares = yield* AllocateApi.allocate(tipTotal, weights, strategy);

    const roundingTotal = yield* Ledger.rounding(state);
    const roundingShares = yield* AllocateApi.allocate(roundingTotal, weights, strategy);

    const exclusiveTaxLines = Array.filter(state.taxLines, (taxLine) => !taxLine.included);

    const genericTaxLines = Array.filter(
      exclusiveTaxLines,
      (taxLine) => !Array.some(state.lines, (line) => taxBelongsToLine(taxLine, line)),
    );

    const genericTaxTotal = yield* sumMoney(
      zero,
      Array.map(genericTaxLines, (taxLine) => taxLine.amount),
    );

    const genericTaxShares = yield* AllocateApi.allocate(genericTaxTotal, weights, strategy);

    return yield* Effect.forEach(
      state.lines,
      (line, index) =>
        Effect.gen(function* () {
          const gross = grosses[index];
          const orderShare = orderAdjustmentShares[index];
          const feeShare = feeShares[index];
          const tipShare = tipShares[index];
          const roundingShare = roundingShares[index];
          const genericTaxShare = genericTaxShares[index];

          if (
            gross === undefined ||
            orderShare === undefined ||
            feeShare === undefined ||
            tipShare === undefined ||
            roundingShare === undefined ||
            genericTaxShare === undefined
          ) {
            return yield* invalid("lines", `Missing allocation for line: ${line.id}`);
          }

          const directAdjustments = Array.filter(
            state.adjustments,
            (adjustment) => adjustment.lineId === line.id,
          );

          const directDiscount = yield* sumMoney(
            zero,
            Array.map(directAdjustments, (adjustment) => adjustment.amount),
          );

          const discounts = yield* Money.add(directDiscount, orderShare);

          const directTaxLines = Array.filter(exclusiveTaxLines, (taxLine) =>
            taxBelongsToLine(taxLine, line),
          );

          const directTax = yield* sumMoney(
            zero,
            Array.map(directTaxLines, (taxLine) => taxLine.amount),
          );

          const tax = yield* Money.add(directTax, genericTaxShare);

          const afterDiscount = yield* Money.subtract(gross, discounts);
          const withFees = yield* Money.add(afterDiscount, feeShare);
          const withTax = yield* Money.add(withFees, tax);
          const withRounding = yield* Money.add(withTax, roundingShare);
          const amount = yield* Money.add(withRounding, tipShare);

          return {
            lineId: line.id,
            gross,
            discounts,
            fees: feeShare,
            tax,
            rounding: roundingShare,
            tip: tipShare,
            amount,
          };
        }),
      { concurrency: 1 },
    );
  });

const toRefundLine = (accounting: LineAccounting): RefundLine =>
  RefundLine.make({
    lineId: accounting.lineId,
    gross: accounting.gross,
    discounts: accounting.discounts,
    fees: accounting.fees,
    tax: accounting.tax,
    rounding: accounting.rounding,
    tip: accounting.tip,
    amount: accounting.amount,
  });

const buildRefund = (
  currency: Currency.Currency<string>,
  id: string,
  lines: ReadonlyArray<RefundLine>,
): Effect.Effect<Refund, PricingError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);

    const amount = yield* sumMoney(
      zero,
      Array.map(lines, (line) => line.amount),
    );

    return Refund.make({ id, lines, amount });
  });

export const full = (
  state: Split.CheckState,
  id = "refund-full",
  strategy: RemainderStrategy = "highest-value",
): Effect.Effect<Refund, RefundError> =>
  Effect.gen(function* () {
    const accountings = yield* lineAccounting(state, strategy);
    const lines = Array.map(accountings, toRefundLine);

    return yield* buildRefund(state.currency, id, lines);
  });

export const lines = (
  state: Split.CheckState,
  lineIds: ReadonlyArray<string>,
  id = "refund-lines",
  strategy: RemainderStrategy = "highest-value",
): Effect.Effect<Refund, RefundError> =>
  Effect.gen(function* () {
    if (lineIds.length === 0) {
      return yield* invalid("lineIds", "At least one line is required");
    }

    const accountings = yield* lineAccounting(state, strategy);
    const requested = Array.dedupe(lineIds);

    const selected = yield* Effect.forEach(
      requested,
      (lineId) =>
        Effect.gen(function* () {
          const accounting = Array.findFirst(
            accountings,
            (candidate) => candidate.lineId === lineId,
          );

          if (Option.isNone(accounting)) {
            return yield* invalid("lineIds", `Unknown line: ${lineId}`);
          }

          return toRefundLine(accounting.value);
        }),
      { concurrency: 1 },
    );

    return yield* buildRefund(state.currency, id, selected);
  });

export const line = (
  state: Split.CheckState,
  lineId: string,
  id = "refund-line",
  strategy: RemainderStrategy = "highest-value",
): Effect.Effect<Refund, RefundError> => lines(state, [lineId], id, strategy);

const refundWeights = (accountings: ReadonlyArray<LineAccounting>): ReadonlyArray<bigint> => {
  const maxScale = Array.reduce(accountings, 0, (current, accounting) =>
    Math.max(current, accounting.amount.scale),
  );

  const weights = Array.map(accountings, (accounting) => {
    if (!Money.isPositive(accounting.amount)) {
      return 0n;
    }

    return (
      accounting.amount.amount *
      accounting.amount.currency.base ** BigInt(maxScale - accounting.amount.scale)
    );
  });

  return Array.some(weights, (weight) => weight > 0n) ? weights : Array.map(accountings, () => 1n);
};

const scaleAccounting = (
  accounting: LineAccounting,
  share: Money.Money<string>,
): Effect.Effect<RefundLine, RefundError> =>
  Effect.gen(function* () {
    const scale = Math.max(share.scale, accounting.amount.scale);
    const shareScaled = share.amount * share.currency.base ** BigInt(scale - share.scale);

    const fullScaled =
      accounting.amount.amount *
      accounting.amount.currency.base ** BigInt(scale - accounting.amount.scale);

    if (fullScaled <= 0n) {
      return yield* invalid("amount", `Cannot partially refund line: ${accounting.lineId}`);
    }

    const fraction = Rational.makeUnsafe(shareScaled, fullScaled);
    const gross = yield* Money.multiply(accounting.gross, fraction);
    const discounts = yield* Money.multiply(accounting.discounts, fraction);
    const fees = yield* Money.multiply(accounting.fees, fraction);
    const tax = yield* Money.multiply(accounting.tax, fraction);
    const rounding = yield* Money.multiply(accounting.rounding, fraction);
    const tip = yield* Money.multiply(accounting.tip, fraction);

    const afterDiscount = yield* Money.subtract(gross, discounts);
    const withFees = yield* Money.add(afterDiscount, fees);
    const withTax = yield* Money.add(withFees, tax);
    const withRounding = yield* Money.add(withTax, rounding);
    const computed = yield* Money.add(withRounding, tip);
    const delta = yield* Money.subtract(share, computed);
    const adjustedGross = yield* Money.add(gross, delta);

    return RefundLine.make({
      lineId: accounting.lineId,
      gross: adjustedGross,
      discounts,
      fees,
      tax,
      rounding,
      tip,
      amount: share,
    });
  });

export const partial = (
  state: Split.CheckState,
  amount: Money.Money<string>,
  id = "refund-partial",
  strategy: RemainderStrategy = "highest-value",
): Effect.Effect<Refund, RefundError> =>
  Effect.gen(function* () {
    const accountings = yield* lineAccounting(state, strategy);

    if (accountings.length === 0) {
      return yield* invalid("lines", "Cannot refund a check without lines");
    }

    const zero = yield* Money.zero(state.currency, amount.scale);
    const normalized = yield* Money.add(zero, amount);

    if (!Money.isPositive(normalized)) {
      return yield* invalid("amount", "Partial refund amount must be positive");
    }

    const fullLines = Array.map(accountings, toRefundLine);
    const fullRefund = yield* buildRefund(state.currency, id, fullLines);
    const exceeds = yield* Money.lessThan(fullRefund.amount, normalized);

    if (exceeds) {
      return yield* invalid("amount", "Partial refund exceeds the paid total");
    }

    if (Money.equal(normalized, fullRefund.amount)) {
      return fullRefund;
    }

    const weights = refundWeights(accountings);
    const shares = yield* AllocateApi.allocate(normalized, weights, strategy);

    const refundLines = yield* Effect.forEach(
      accountings,
      (accounting, index) =>
        Effect.gen(function* () {
          const share = shares[index];

          if (share === undefined) {
            return yield* invalid("amount", `Missing refund allocation for: ${accounting.lineId}`);
          }

          if (Money.isZero(share)) {
            return [];
          }

          if (Money.equal(share, accounting.amount)) {
            return [toRefundLine(accounting)];
          }

          const scaled = yield* scaleAccounting(accounting, share);

          return [scaled];
        }),
      { concurrency: 1 },
    );

    return yield* buildRefund(state.currency, id, Array.flatten(refundLines));
  });

export const ofAmount = partial;
