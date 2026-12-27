import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import type * as Model from "./Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact refund arithmetic
import * as AllocateApi from "./money/Allocate.ts";
import type { RemainderStrategy } from "./money/Allocate.ts";
import type * as Currency from "./money/Currency.ts";
import type {
  CurrencyMismatchError,
  InvalidRatiosError,
  InvalidScaleError,
} from "./money/Error.ts";
import * as Money from "./money/Money.ts";
import type * as Split from "./Split.ts";
import * as Quantity from "./units/Quantity.ts";

export type RefundError = PricingError | InvalidRatiosError;

export class RefundLine extends Schema.Class<RefundLine, { readonly brand: unique symbol }>(
  "RefundLine",
)({
  lineId: Schema.String,
  quantity: Schema.optionalKey(Quantity.Schema),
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
  payoutKind: Schema.optionalKey(Schema.String),
}) {}

export class RefundLineQuantity extends Schema.Class<
  RefundLineQuantity,
  { readonly brand: unique symbol }
>("RefundLineQuantity")({
  lineId: Schema.String,
  quantity: Quantity.Schema,
}) {}

export interface RefundLineQuantityInput {
  readonly lineId: string;
  readonly quantity: Quantity.Quantity<string>;
}

export interface RefundOptions {
  readonly id?: string;
  readonly strategy?: RemainderStrategy;
  readonly priorRefunds?: ReadonlyArray<Refund>;
  readonly payoutKind?: string;
}

interface NormalizedRefundOptions {
  readonly id: string;
  readonly strategy: RemainderStrategy;
  readonly priorRefunds: ReadonlyArray<Refund>;
  readonly payoutKind?: string;
}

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

interface PriorTotals extends LineAccounting {
  readonly quantity: Rational.Rational;
}

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const resolveRefundOptions = (
  defaultId: string,
  idOrOptions?: string | RefundOptions,
  strategy?: RemainderStrategy,
): NormalizedRefundOptions => {
  if (Predicate.isString(idOrOptions)) {
    return {
      id: idOrOptions,
      strategy: strategy ?? "highest-value",
      priorRefunds: [],
    };
  }

  const options = idOrOptions ?? {};

  const payoutKindProps =
    options.payoutKind === undefined ? {} : { payoutKind: options.payoutKind };

  return {
    id: options.id ?? defaultId,
    strategy: options.strategy ?? strategy ?? "highest-value",
    priorRefunds: options.priorRefunds ?? [],
    ...payoutKindProps,
  };
};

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

const refundLineFields = (accounting: LineAccounting) => ({
  lineId: accounting.lineId,
  gross: accounting.gross,
  discounts: accounting.discounts,
  fees: accounting.fees,
  tax: accounting.tax,
  rounding: accounting.rounding,
  tip: accounting.tip,
  amount: accounting.amount,
});

const toRefundLine = (accounting: LineAccounting): RefundLine =>
  RefundLine.make(refundLineFields(accounting));

const toQuantifiedRefundLine = (
  accounting: LineAccounting,
  quantity: Quantity.Quantity<string>,
): RefundLine =>
  RefundLine.make({
    ...refundLineFields(accounting),
    quantity,
  });

const buildRefund = (
  currency: Currency.Currency<string>,
  id: string,
  lines: ReadonlyArray<RefundLine>,
  payoutKind?: string,
): Effect.Effect<Refund, PricingError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);

    const amount = yield* sumMoney(
      zero,
      Array.map(lines, (line) => line.amount),
    );

    return payoutKind === undefined
      ? Refund.make({ id, lines, amount })
      : Refund.make({ id, lines, amount, payoutKind });
  });

export const withPayoutKind = (refund: Refund, payoutKind: string): Refund =>
  Refund.make({
    id: refund.id,
    lines: refund.lines,
    amount: refund.amount,
    payoutKind,
  });

export const full = (
  state: Split.CheckState,
  idOrOptions?: string | RefundOptions,
  strategy?: RemainderStrategy,
): Effect.Effect<Refund, RefundError> =>
  Effect.gen(function* () {
    const options = resolveRefundOptions("refund-full", idOrOptions, strategy);
    const accountings = yield* lineAccounting(state, options.strategy);
    const lines = Array.map(accountings, (accounting) => toRefundLine(accounting));

    return yield* buildRefund(state.currency, options.id, lines, options.payoutKind);
  });

const refundLines = (
  state: Split.CheckState,
  lineIds: ReadonlyArray<string>,
  options: NormalizedRefundOptions,
): Effect.Effect<Refund, RefundError> =>
  Effect.gen(function* () {
    if (lineIds.length === 0) {
      return yield* invalid("lineIds", "At least one line is required");
    }

    const accountings = yield* lineAccounting(state, options.strategy);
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

    return yield* buildRefund(state.currency, options.id, selected, options.payoutKind);
  });

export const lines = (
  state: Split.CheckState,
  lineIds: ReadonlyArray<string>,
  idOrOptions?: string | RefundOptions,
  strategy?: RemainderStrategy,
): Effect.Effect<Refund, RefundError> =>
  refundLines(state, lineIds, resolveRefundOptions("refund-lines", idOrOptions, strategy));

export const line = (
  state: Split.CheckState,
  lineId: string,
  idOrOptions?: string | RefundOptions,
  strategy?: RemainderStrategy,
): Effect.Effect<Refund, RefundError> =>
  refundLines(state, [lineId], resolveRefundOptions("refund-line", idOrOptions, strategy));

const addPriorComponents = (
  totals: LineAccounting,
  prior: RefundLine,
): Effect.Effect<LineAccounting, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const gross = yield* Money.add(totals.gross, prior.gross);
    const discounts = yield* Money.add(totals.discounts, prior.discounts);
    const fees = yield* Money.add(totals.fees, prior.fees);
    const tax = yield* Money.add(totals.tax, prior.tax);
    const rounding = yield* Money.add(totals.rounding, prior.rounding);
    const tip = yield* Money.add(totals.tip, prior.tip);
    const amount = yield* Money.add(totals.amount, prior.amount);

    return {
      lineId: totals.lineId,
      gross,
      discounts,
      fees,
      tax,
      rounding,
      tip,
      amount,
    };
  });

const accumulatePriorLine = (
  line: Model.LineItem,
  accounting: LineAccounting,
  totals: PriorTotals,
  prior: RefundLine,
): Effect.Effect<PriorTotals, RefundError> =>
  Effect.gen(function* () {
    if (prior.lineId !== line.id) {
      return totals;
    }

    if (prior.quantity !== undefined) {
      if (prior.quantity.dimension !== line.quantity.dimension) {
        return yield* invalid("priorRefunds", `Quantity dimension mismatch for line: ${line.id}`);
      }

      const priorBase = Quantity.toBase(prior.quantity);

      if (!Rational.isPositive(priorBase)) {
        return yield* invalid(
          "priorRefunds",
          `Refunded quantity must be positive for line: ${line.id}`,
        );
      }

      const next = yield* addPriorComponents(totals, prior);

      return { ...next, quantity: Rational.sum(totals.quantity, priorBase) };
    }

    if (Money.equal(prior.amount, accounting.amount)) {
      const next = yield* addPriorComponents(totals, prior);

      return {
        ...next,
        quantity: Rational.sum(totals.quantity, Quantity.toBase(line.quantity)),
      };
    }

    if (Money.isZero(prior.amount)) {
      return totals;
    }

    return yield* invalid(
      "priorRefunds",
      `Cannot mix quantity refunds with an unquantified partial refund on line: ${line.id}`,
    );
  });

const collectPriorTotals = (
  currency: Currency.Currency<string>,
  line: Model.LineItem,
  accounting: LineAccounting,
  priorRefunds: ReadonlyArray<Refund>,
): Effect.Effect<PriorTotals, RefundError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);

    const initial: PriorTotals = {
      lineId: line.id,
      quantity: Rational.fromBigInt(0n),
      gross: zero,
      discounts: zero,
      fees: zero,
      tax: zero,
      rounding: zero,
      tip: zero,
      amount: zero,
    };

    const priorLines = Array.flatMap(priorRefunds, (refund) => refund.lines);

    return yield* Effect.reduce(
      priorLines,
      () => initial,
      (totals, prior) => accumulatePriorLine(line, accounting, totals, prior),
    );
  });

const subtractAccounting = (
  accounting: LineAccounting,
  prior: LineAccounting,
): Effect.Effect<LineAccounting, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const gross = yield* Money.subtract(accounting.gross, prior.gross);
    const discounts = yield* Money.subtract(accounting.discounts, prior.discounts);
    const fees = yield* Money.subtract(accounting.fees, prior.fees);
    const tax = yield* Money.subtract(accounting.tax, prior.tax);
    const rounding = yield* Money.subtract(accounting.rounding, prior.rounding);
    const tip = yield* Money.subtract(accounting.tip, prior.tip);
    const amount = yield* Money.subtract(accounting.amount, prior.amount);

    return {
      lineId: accounting.lineId,
      gross,
      discounts,
      fees,
      tax,
      rounding,
      tip,
      amount,
    };
  });

const ledgerAmountFromComponents = (
  components: Pick<LineAccounting, "gross" | "discounts" | "fees" | "tax" | "rounding" | "tip">,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const afterDiscount = yield* Money.subtract(components.gross, components.discounts);
    const withFees = yield* Money.add(afterDiscount, components.fees);
    const withTax = yield* Money.add(withFees, components.tax);
    const withRounding = yield* Money.add(withTax, components.rounding);

    return yield* Money.add(withRounding, components.tip);
  });

const scaleAccountingByQuantity = (
  accounting: LineAccounting,
  fraction: Rational.Rational,
): Effect.Effect<LineAccounting, RefundError> =>
  Effect.gen(function* () {
    const initialGross = yield* Money.multiply(accounting.gross, fraction);
    const discounts = yield* Money.multiply(accounting.discounts, fraction);
    const fees = yield* Money.multiply(accounting.fees, fraction);
    const tax = yield* Money.multiply(accounting.tax, fraction);
    const rounding = yield* Money.multiply(accounting.rounding, fraction);
    const tip = yield* Money.multiply(accounting.tip, fraction);
    const target = yield* Money.multiply(accounting.amount, fraction);

    const computed = yield* ledgerAmountFromComponents({
      gross: initialGross,
      discounts,
      fees,
      tax,
      rounding,
      tip,
    });

    const delta = yield* Money.subtract(target, computed);
    const gross = yield* Money.add(initialGross, delta);

    const amount = yield* ledgerAmountFromComponents({
      gross,
      discounts,
      fees,
      tax,
      rounding,
      tip,
    });

    return {
      lineId: accounting.lineId,
      gross,
      discounts,
      fees,
      tax,
      rounding,
      tip,
      amount,
    };
  });

const refundQuantityLine = (
  currency: Currency.Currency<string>,
  line: Model.LineItem,
  accounting: LineAccounting,
  priorRefunds: ReadonlyArray<Refund>,
  request: RefundLineQuantityInput,
): Effect.Effect<RefundLine, RefundError> =>
  Effect.gen(function* () {
    if (request.quantity.dimension !== line.quantity.dimension) {
      return yield* invalid("quantity", `Quantity dimension mismatch for line: ${line.id}`);
    }

    const originalBase = Quantity.toBase(line.quantity);

    if (!Rational.isPositive(originalBase)) {
      return yield* invalid("quantity", `Line quantity must be positive: ${line.id}`);
    }

    const requestedBase = Quantity.toBase(request.quantity);

    if (!Rational.isPositive(requestedBase)) {
      return yield* invalid("quantity", `Refund quantity must be positive: ${line.id}`);
    }

    const totals = yield* collectPriorTotals(currency, line, accounting, priorRefunds);
    const nextQuantity = Rational.sum(totals.quantity, requestedBase);

    if (Rational.isPositive(Rational.subtract(nextQuantity, originalBase))) {
      return yield* invalid("quantity", `Refund quantity exceeds line quantity: ${line.id}`);
    }

    const isFinal = Rational.equals(nextQuantity, originalBase);

    const refundAccounting = isFinal
      ? yield* subtractAccounting(accounting, totals)
      : yield* scaleAccountingByQuantity(
          accounting,
          Rational.divideUnsafe(requestedBase, originalBase),
        );

    return toQuantifiedRefundLine(refundAccounting, request.quantity);
  });

export const remainingQuantities = (
  state: Split.CheckState,
  priorRefunds?: ReadonlyArray<Refund>,
): Effect.Effect<ReadonlyArray<RefundLineQuantity>, RefundError> =>
  Effect.gen(function* () {
    const accountings = yield* lineAccounting(state, "highest-value");
    const prior = priorRefunds ?? [];

    return yield* Effect.forEach(
      state.lines,
      (line, index) =>
        Effect.gen(function* () {
          const accounting = accountings[index];

          if (accounting === undefined) {
            return yield* invalid("lines", `Missing accounting for line: ${line.id}`);
          }

          const originalBase = Quantity.toBase(line.quantity);

          if (!Rational.isPositive(originalBase)) {
            return yield* invalid("quantity", `Line quantity must be positive: ${line.id}`);
          }

          const totals = yield* collectPriorTotals(state.currency, line, accounting, prior);
          const remainingBase = Rational.subtract(originalBase, totals.quantity);

          if (Rational.isNegative(remainingBase)) {
            return yield* invalid(
              "priorRefunds",
              `Refunded quantity exceeds line quantity: ${line.id}`,
            );
          }

          const remainingValue = Rational.divideUnsafe(remainingBase, line.quantity.unit.factor);

          return RefundLineQuantity.make({
            lineId: line.id,
            quantity: Quantity.make(line.quantity.unit, remainingValue),
          });
        }),
      { concurrency: 1 },
    );
  });

export const byQuantities = (
  state: Split.CheckState,
  requests: ReadonlyArray<RefundLineQuantityInput>,
  options?: RefundOptions,
): Effect.Effect<Refund, RefundError> =>
  Effect.gen(function* () {
    if (requests.length === 0) {
      return yield* invalid("requests", "At least one refund line is required");
    }

    const duplicate = Array.findFirst(requests, (request, index) =>
      Array.some(
        requests,
        (candidate, candidateIndex) =>
          candidateIndex !== index && candidate.lineId === request.lineId,
      ),
    );

    if (Option.isSome(duplicate)) {
      return yield* invalid("lineId", `Duplicate line: ${duplicate.value.lineId}`);
    }

    const resolved = resolveRefundOptions("refund-quantities", options, undefined);
    const accountings = yield* lineAccounting(state, resolved.strategy);

    const refundLines = yield* Effect.forEach(
      requests,
      (request) =>
        Effect.gen(function* () {
          const lineIndex = Array.findFirstIndex(state.lines, (line) => line.id === request.lineId);

          if (Option.isNone(lineIndex)) {
            return yield* invalid("lineId", `Unknown line: ${request.lineId}`);
          }

          const line = state.lines[lineIndex.value];
          const accounting = accountings[lineIndex.value];

          if (line === undefined || accounting === undefined) {
            return yield* invalid("lineId", `Unknown line: ${request.lineId}`);
          }

          return yield* refundQuantityLine(
            state.currency,
            line,
            accounting,
            resolved.priorRefunds,
            request,
          );
        }),
      { concurrency: 1 },
    );

    return yield* buildRefund(state.currency, resolved.id, refundLines, resolved.payoutKind);
  });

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
  idOrOptions?: string | RefundOptions,
  strategy?: RemainderStrategy,
): Effect.Effect<Refund, RefundError> =>
  Effect.gen(function* () {
    const options = resolveRefundOptions("refund-partial", idOrOptions, strategy);
    const accountings = yield* lineAccounting(state, options.strategy);

    if (accountings.length === 0) {
      return yield* invalid("lines", "Cannot refund a check without lines");
    }

    const zero = yield* Money.zero(state.currency, amount.scale);
    const normalized = yield* Money.add(zero, amount);

    if (!Money.isPositive(normalized)) {
      return yield* invalid("amount", "Partial refund amount must be positive");
    }

    const fullLines = Array.map(accountings, (accounting) => toRefundLine(accounting));

    const fullRefund = yield* buildRefund(
      state.currency,
      options.id,
      fullLines,
      options.payoutKind,
    );

    const exceeds = yield* Money.lessThan(fullRefund.amount, normalized);

    if (exceeds) {
      return yield* invalid("amount", "Partial refund exceeds the paid total");
    }

    if (Money.equal(normalized, fullRefund.amount)) {
      return fullRefund;
    }

    const weights = refundWeights(accountings);
    const shares = yield* AllocateApi.allocate(normalized, weights, options.strategy);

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

    return yield* buildRefund(
      state.currency,
      options.id,
      Array.flatten(refundLines),
      options.payoutKind,
    );
  });

export const ofAmount = partial;
