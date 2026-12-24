import type * as Currency from "@recipt/money/Currency";
import type { CurrencyMismatchError, InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { UnbalancedLedgerError, type UnbalancedComponent, type PricingError } from "./Error.ts";
import * as Model from "./Model.ts";

interface PricingStateInput {
  readonly currency: Currency.Currency<string>;
  readonly lines: ReadonlyArray<Model.LineItem>;
  readonly adjustments: ReadonlyArray<Model.Adjustment>;
  readonly taxLines: ReadonlyArray<Model.TaxLine>;
  readonly fees: ReadonlyArray<Model.FeeLine>;
  readonly tips: ReadonlyArray<Model.TipLine>;
  readonly rounding: ReadonlyArray<Model.RoundingLine>;
}

const sumMoney = (
  currency: Currency.Currency<string>,
  moneys: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);

    return yield* Effect.reduce(
      moneys,
      () => zero,
      (total, amount) => Money.add(total, amount),
    );
  });

export const modifierAmount = (
  modifier: Model.Modifier,
): Effect.Effect<Money.Money<string>, never> =>
  Money.multiply(modifier.unitPrice, modifier.quantity.value);

export const lineGross = (
  line: Model.LineItem,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const base = yield* Money.multiply(line.unitPrice, line.quantity.value);
    const modifiers = yield* Effect.forEach(line.modifiers, modifierAmount, { concurrency: 1 });

    return yield* Effect.reduce(
      modifiers,
      () => base,
      (total, amount) => Money.add(total, amount),
    );
  });

export const gross = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const lineTotals = yield* Effect.forEach(state.lines, lineGross, { concurrency: 1 });

    return yield* sumMoney(state.currency, lineTotals);
  });

export const discounts = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  sumMoney(
    state.currency,
    Array.map(state.adjustments, (adjustment) => adjustment.amount),
  );

export const fees = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  sumMoney(
    state.currency,
    Array.map(state.fees, (fee) => fee.amount),
  );

export const tax = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  sumMoney(
    state.currency,
    Array.map(state.taxLines, (taxLine) => taxLine.amount),
  );

const exclusiveTax = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  sumMoney(
    state.currency,
    Array.map(
      Array.filter(state.taxLines, (taxLine) => !taxLine.included),
      (taxLine) => taxLine.amount,
    ),
  );

export const rounding = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  sumMoney(
    state.currency,
    Array.map(state.rounding, (roundingLine) => roundingLine.amount),
  );

export const tip = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  sumMoney(
    state.currency,
    Array.map(state.tips, (tipLine) => tipLine.amount),
  );

export const totals = (state: PricingStateInput): Effect.Effect<Model.Totals, PricingError> =>
  Effect.gen(function* () {
    const grossTotal = yield* gross(state);
    const discountTotal = yield* discounts(state);
    const feeTotal = yield* fees(state);
    const taxTotal = yield* tax(state);
    const exclusiveTaxTotal = yield* exclusiveTax(state);
    const roundingTotal = yield* rounding(state);
    const tipTotal = yield* tip(state);
    const afterDiscounts = yield* Money.subtract(grossTotal, discountTotal);
    const withFees = yield* Money.add(afterDiscounts, feeTotal);
    const withTax = yield* Money.add(withFees, exclusiveTaxTotal);
    const withRounding = yield* Money.add(withTax, roundingTotal);
    const grandTotal = yield* Money.add(withRounding, tipTotal);

    return Model.Totals.make({
      gross: grossTotal,
      discounts: discountTotal,
      fees: feeTotal,
      tax: taxTotal,
      rounding: roundingTotal,
      tip: tipTotal,
      grandTotal,
    });
  });

export const grandTotal = (
  state: PricingStateInput,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.map(totals(state), (result) => result.grandTotal);

const assertComponent = (
  component: UnbalancedComponent,
  expected: Money.Money<string>,
  actual: Money.Money<string>,
): Effect.Effect<void, UnbalancedLedgerError> =>
  Money.equal(expected, actual)
    ? Effect.void
    : Effect.fail(UnbalancedLedgerError.make({ component, expected, actual }));

export const assertBalanced = (
  snapshot: Model.ReceiptSnapshot,
): Effect.Effect<void, PricingError> =>
  Effect.gen(function* () {
    const recomputed = yield* totals(snapshot);

    yield* assertComponent("gross", recomputed.gross, snapshot.totals.gross);
    yield* assertComponent("discounts", recomputed.discounts, snapshot.totals.discounts);
    yield* assertComponent("fees", recomputed.fees, snapshot.totals.fees);
    yield* assertComponent("tax", recomputed.tax, snapshot.totals.tax);
    yield* assertComponent("rounding", recomputed.rounding, snapshot.totals.rounding);
    yield* assertComponent("tip", recomputed.tip, snapshot.totals.tip);
    yield* assertComponent("grandTotal", recomputed.grandTotal, snapshot.totals.grandTotal);
    const afterDiscounts = yield* Money.subtract(snapshot.totals.gross, snapshot.totals.discounts);
    const withFees = yield* Money.add(afterDiscounts, snapshot.totals.fees);
    const exclusiveTaxTotal = yield* exclusiveTax(snapshot);
    const withTax = yield* Money.add(withFees, exclusiveTaxTotal);
    const withRounding = yield* Money.add(withTax, snapshot.totals.rounding);
    const withTip = yield* Money.add(withRounding, snapshot.totals.tip);

    yield* assertComponent("grandTotal", withTip, snapshot.totals.grandTotal);
  });
