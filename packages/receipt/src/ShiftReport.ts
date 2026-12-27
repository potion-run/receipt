import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { PricingError } from "./Error.ts";
import * as Model from "./Model.ts";
import * as Currency from "./money/Currency.ts";
import * as Money from "./money/Money.ts";
import * as Refund from "./Refund.ts";
import * as Tender from "./Tender.ts";

export class OpeningFloat extends Schema.TaggedClass<
  OpeningFloat,
  { readonly brand: unique symbol }
>()("OpeningFloat", {
  amount: Money.Schema,
  id: Schema.optionalKey(Schema.String),
}) {}

export class PayIn extends Schema.TaggedClass<PayIn, { readonly brand: unique symbol }>()("PayIn", {
  amount: Money.Schema,
  id: Schema.optionalKey(Schema.String),
}) {}

export class PayOut extends Schema.TaggedClass<PayOut, { readonly brand: unique symbol }>()(
  "PayOut",
  {
    amount: Money.Schema,
    id: Schema.optionalKey(Schema.String),
  },
) {}

export class CashDrop extends Schema.TaggedClass<CashDrop, { readonly brand: unique symbol }>()(
  "CashDrop",
  {
    amount: Money.Schema,
    id: Schema.optionalKey(Schema.String),
  },
) {}

export const DrawerEvent = Schema.Union([OpeningFloat, PayIn, PayOut, CashDrop]);

export type DrawerEvent = typeof DrawerEvent.Type;

export const TenderKind = Schema.Literals([
  "cash",
  "card",
  "gift-card",
  "store-credit",
  "loyalty-points",
]);

export type TenderKind = typeof TenderKind.Type;

export class TaxTotal extends Schema.Class<TaxTotal, { readonly brand: unique symbol }>("TaxTotal")(
  {
    rateId: Schema.String,
    rate: Schema.Finite,
    base: Money.Schema,
    amount: Money.Schema,
  },
) {}

export class TenderTotal extends Schema.Class<
  TenderTotal,
  {
    readonly brand: unique symbol;
  }
>("TenderTotal")({
  kind: Schema.String,
  amount: Money.Schema,
}) {}

export class ShiftInput extends Schema.Class<ShiftInput, { readonly brand: unique symbol }>(
  "ShiftInput",
)({
  currency: Currency.Schema,
  receipts: Schema.Array(Model.ReceiptSnapshot).pipe(Schema.optionalKey),
  settlements: Schema.Array(Tender.Settlement).pipe(Schema.optionalKey),
  refunds: Schema.Array(Refund.Refund).pipe(Schema.optionalKey),
  drawerEvents: Schema.Array(DrawerEvent).pipe(Schema.optionalKey),
  countedCash: Schema.optionalKey(Money.Schema),
}) {}

export class ShiftSummary extends Schema.Class<ShiftSummary, { readonly brand: unique symbol }>(
  "ShiftSummary",
)({
  currency: Currency.Schema,
  receiptCount: Schema.Int,
  receiptTotals: Model.Totals,
  settlementCount: Schema.Int,
  settlementAmountPaid: Money.Schema,
  settlementChangeDue: Money.Schema,
  settlementBalanceDue: Money.Schema,
  settlementCashRoundingDelta: Money.Schema,
  refundCount: Schema.Int,
  refundTotal: Money.Schema,
  taxTotals: Schema.Array(TaxTotal),
  tenderTotals: Schema.Array(TenderTotal),
  openingFloat: Money.Schema,
  cashReceived: Money.Schema,
  cashChange: Money.Schema,
  cashRefunded: Money.Schema,
  nonCashRefunded: Money.Schema,
  payIns: Money.Schema,
  payOuts: Money.Schema,
  cashDrops: Money.Schema,
  expectedCashDrawer: Money.Schema,
  countedCash: Money.Schema,
  overShortVariance: Money.Schema,
}) {}

const sumMoney = (
  currency: Currency.Currency<string>,
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);

    return yield* Effect.reduce(
      amounts,
      () => zero,
      (total, amount) => Money.add(total, amount),
    );
  });

const sumTotals = (
  currency: Currency.Currency<string>,
  totals: ReadonlyArray<Model.Totals>,
): Effect.Effect<Model.Totals, PricingError> =>
  Effect.gen(function* () {
    const gross = yield* sumMoney(
      currency,
      Array.map(totals, (entry) => entry.gross),
    );

    const discounts = yield* sumMoney(
      currency,
      Array.map(totals, (entry) => entry.discounts),
    );

    const fees = yield* sumMoney(
      currency,
      Array.map(totals, (entry) => entry.fees),
    );

    const tax = yield* sumMoney(
      currency,
      Array.map(totals, (entry) => entry.tax),
    );

    const rounding = yield* sumMoney(
      currency,
      Array.map(totals, (entry) => entry.rounding),
    );

    const tip = yield* sumMoney(
      currency,
      Array.map(totals, (entry) => entry.tip),
    );

    const grandTotal = yield* sumMoney(
      currency,
      Array.map(totals, (entry) => entry.grandTotal),
    );

    return Model.Totals.make({
      gross,
      discounts,
      fees,
      tax,
      rounding,
      tip,
      grandTotal,
    });
  });

const rateIdOf = (taxLine: Model.TaxLine): string => {
  const separator = Str.lastIndexOf(":")(taxLine.id);

  return Option.isSome(separator) ? Str.slice(separator.value + 1)(taxLine.id) : taxLine.id;
};

const builtInTenderKinds: ReadonlyArray<string> = [
  "cash",
  "card",
  "gift-card",
  "store-credit",
  "loyalty-points",
];

const tenderKindsOf = (tenders: ReadonlyArray<Tender.Tender>): ReadonlyArray<string> => {
  const tenderKinds = Array.dedupe(Array.map(tenders, (tender) => Tender.kind(tender)));

  const externalKinds = Array.sort(
    Array.filter(tenderKinds, (kind) => !Array.contains(builtInTenderKinds, kind)),
    Order.String,
  );

  return [...builtInTenderKinds, ...externalKinds];
};

const isCashRefund = (refund: Refund.Refund): boolean =>
  refund.payoutKind === undefined || refund.payoutKind === "cash";

const taxTotalsOf = (
  currency: Currency.Currency<string>,
  receipts: ReadonlyArray<Model.ReceiptSnapshot>,
): Effect.Effect<ReadonlyArray<TaxTotal>, PricingError> =>
  Effect.gen(function* () {
    const taxLines = Array.flatten(Array.map(receipts, (receipt) => receipt.taxLines));

    const rateIds = Array.sort(
      Array.dedupe(Array.map(taxLines, (taxLine) => rateIdOf(taxLine))),
      Order.String,
    );

    const grouped = yield* Effect.forEach(
      rateIds,
      (rateId) =>
        Effect.gen(function* () {
          const matching = Array.filter(taxLines, (taxLine) => rateIdOf(taxLine) === rateId);
          const first = matching[0];

          if (first === undefined) {
            return [];
          }

          const base = yield* sumMoney(
            currency,
            Array.map(matching, (taxLine) => taxLine.base),
          );

          const amount = yield* sumMoney(
            currency,
            Array.map(matching, (taxLine) => taxLine.amount),
          );

          return [TaxTotal.make({ rateId, rate: first.rate, base, amount })];
        }),
      { concurrency: 1 },
    );

    return Array.flatten(grouped);
  });

const tenderTotalsOf = (
  currency: Currency.Currency<string>,
  tenders: ReadonlyArray<Tender.Tender>,
): Effect.Effect<ReadonlyArray<TenderTotal>, PricingError> =>
  Effect.forEach(
    tenderKindsOf(tenders),
    (kind) =>
      Effect.gen(function* () {
        const matching = Array.filter(tenders, (tender) => Tender.kind(tender) === kind);

        const amount = yield* sumMoney(
          currency,
          Array.map(matching, (tender) => tender.amount),
        );

        return TenderTotal.make({ kind, amount });
      }),
    { concurrency: 1 },
  );

const eventTotal = (
  currency: Currency.Currency<string>,
  events: ReadonlyArray<DrawerEvent>,
  tag: "OpeningFloat" | "PayIn" | "PayOut" | "CashDrop",
): Effect.Effect<Money.Money<string>, PricingError> =>
  sumMoney(
    currency,
    Array.map(
      Array.filter(events, (event) => Predicate.isTagged(event, tag)),
      (event) => event.amount,
    ),
  );

export const summarize = (input: ShiftInput): Effect.Effect<ShiftSummary, PricingError> =>
  Effect.gen(function* () {
    const currency = input.currency;
    const receipts = input.receipts ?? [];
    const settlements = input.settlements ?? [];
    const refunds = input.refunds ?? [];
    const drawerEvents = input.drawerEvents ?? [];
    const tenders = Array.flatten(Array.map(settlements, (settlement) => settlement.tenders));
    const zero = yield* Money.zero(currency);
    const countedCash = yield* Money.add(zero, input.countedCash ?? zero);

    const receiptTotals = yield* sumTotals(
      currency,
      Array.map(receipts, (receipt) => receipt.totals),
    );

    const settlementAmountPaid = yield* sumMoney(
      currency,
      Array.map(settlements, (settlement) => settlement.amountPaid),
    );

    const settlementChangeDue = yield* sumMoney(
      currency,
      Array.map(settlements, (settlement) => settlement.changeDue),
    );

    const settlementBalanceDue = yield* sumMoney(
      currency,
      Array.map(settlements, (settlement) => settlement.balanceDue),
    );

    const settlementCashRoundingDelta = yield* sumMoney(
      currency,
      Array.map(settlements, (settlement) => settlement.cashRoundingDelta),
    );

    const refundTotal = yield* sumMoney(
      currency,
      Array.map(refunds, (refund) => refund.amount),
    );

    const cashReceived = yield* sumMoney(
      currency,
      Array.map(
        Array.filter(tenders, (tender) => Tender.isCash(tender)),
        (tender) => tender.amount,
      ),
    );

    const cashChange = settlementChangeDue;

    const cashRefunded = yield* sumMoney(
      currency,
      Array.map(
        Array.filter(refunds, (refund) => isCashRefund(refund)),
        (refund) => refund.amount,
      ),
    );

    const nonCashRefunded = yield* Money.subtract(refundTotal, cashRefunded);

    const openingFloat = yield* eventTotal(currency, drawerEvents, "OpeningFloat");
    const payIns = yield* eventTotal(currency, drawerEvents, "PayIn");
    const payOuts = yield* eventTotal(currency, drawerEvents, "PayOut");
    const cashDrops = yield* eventTotal(currency, drawerEvents, "CashDrop");

    const afterChange = yield* Money.subtract(cashReceived, cashChange);
    const afterRefund = yield* Money.subtract(afterChange, cashRefunded);
    const afterPayIns = yield* Money.add(openingFloat, payIns);
    const afterPayOuts = yield* Money.subtract(afterPayIns, payOuts);
    const afterDrops = yield* Money.subtract(afterPayOuts, cashDrops);
    const expectedCashDrawer = yield* Money.add(afterDrops, afterRefund);
    const overShortVariance = yield* Money.subtract(countedCash, expectedCashDrawer);

    const taxTotals = yield* taxTotalsOf(currency, receipts);
    const tenderTotals = yield* tenderTotalsOf(currency, tenders);

    return ShiftSummary.make({
      currency,
      receiptCount: receipts.length,
      receiptTotals,
      settlementCount: settlements.length,
      settlementAmountPaid,
      settlementChangeDue,
      settlementBalanceDue,
      settlementCashRoundingDelta,
      refundCount: refunds.length,
      refundTotal,
      taxTotals,
      tenderTotals,
      openingFloat,
      cashReceived,
      cashChange,
      cashRefunded,
      nonCashRefunded,
      payIns,
      payOuts,
      cashDrops,
      expectedCashDrawer,
      countedCash,
      overShortVariance,
    });
  });
