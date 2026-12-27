import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as CashRounding from "./CashRounding.ts";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Fx from "./Fx.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - FxSnapshot carries exact effect/Rational rates pinned by the workspace catalog
import * as Currency from "./money/Currency.ts";
import type { CurrencyMismatchError, InvalidScaleError } from "./money/Error.ts";
import * as Money from "./money/Money.ts";
import * as Quantity from "./units/Quantity.ts";

export class Cash extends Schema.TaggedClass<Cash, { readonly brand: unique symbol }>()("Cash", {
  id: Schema.String,
  amount: Money.Schema,
}) {}

export class Card extends Schema.TaggedClass<Card, { readonly brand: unique symbol }>()("Card", {
  id: Schema.String,
  amount: Money.Schema,
  reference: Schema.optionalKey(Schema.String),
}) {}

export class GiftCard extends Schema.TaggedClass<GiftCard, { readonly brand: unique symbol }>()(
  "GiftCard",
  {
    id: Schema.String,
    amount: Money.Schema,
    code: Schema.optionalKey(Schema.String),
  },
) {}

export class StoreCredit extends Schema.TaggedClass<
  StoreCredit,
  { readonly brand: unique symbol }
>()("StoreCredit", {
  id: Schema.String,
  amount: Money.Schema,
  accountId: Schema.optionalKey(Schema.String),
}) {}

export class LoyaltyPoints extends Schema.TaggedClass<
  LoyaltyPoints,
  { readonly brand: unique symbol }
>()("LoyaltyPoints", {
  id: Schema.String,
  amount: Money.Schema,
  points: Schema.optionalKey(Quantity.Schema),
  memberId: Schema.optionalKey(Schema.String),
}) {}

export const ExternalTenderCategory = Schema.Literals([
  "card",
  "qr",
  "wallet",
  "bank-transfer",
  "voucher",
  "other",
]);

export type ExternalTenderCategory = typeof ExternalTenderCategory.Type;

export class External extends Schema.TaggedClass<External, { readonly brand: unique symbol }>()(
  "External",
  {
    id: Schema.String,
    method: Schema.String,
    amount: Money.Schema,
    category: Schema.optionalKey(ExternalTenderCategory),
    provider: Schema.optionalKey(Schema.String),
    label: Schema.optionalKey(Schema.String),
    reference: Schema.optionalKey(Schema.String),
    metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  },
) {}

export const Tender = Schema.Union([Cash, Card, GiftCard, StoreCredit, LoyaltyPoints, External]);

export type Tender = typeof Tender.Type;

export const isCash = (tender: Tender): tender is Cash => Predicate.isTagged(tender, "Cash");

export const kind = (tender: Tender): string =>
  Match.value(tender).pipe(
    Match.tagsExhaustive({
      Cash: () => "cash",
      Card: () => "card",
      GiftCard: () => "gift-card",
      StoreCredit: () => "store-credit",
      LoyaltyPoints: () => "loyalty-points",
      External: (external) => external.method,
    }),
  );

export const label = (tender: Tender): string =>
  Match.value(tender).pipe(
    Match.tagsExhaustive({
      Cash: () => "Cash",
      Card: (card) => (card.reference === undefined ? "Card" : `Card ${card.reference}`),
      GiftCard: (giftCard) =>
        giftCard.code === undefined ? "Gift card" : `Gift card ${giftCard.code}`,
      StoreCredit: (storeCredit) =>
        storeCredit.accountId === undefined
          ? "Store credit"
          : `Store credit ${storeCredit.accountId}`,
      LoyaltyPoints: (points) =>
        points.memberId === undefined ? "Loyalty points" : `Loyalty points ${points.memberId}`,
      External: (external) => {
        const base = external.label ?? external.method;

        return external.reference === undefined ? base : `${base} ${external.reference}`;
      },
    }),
  );

export class Settlement extends Schema.Class<Settlement, { readonly brand: unique symbol }>(
  "Settlement",
)({
  currency: Currency.Schema,
  tenders: Schema.Array(Tender),
  totals: Model.Totals,
  amountPaid: Money.Schema,
  balanceDue: Money.Schema,
  changeDue: Money.Schema,
  cashRoundingDelta: Money.Schema,
  rounding: Schema.Array(CashRounding.CashRoundingResult),
  fx: Schema.optionalKey(Fx.FxSnapshot),
}) {
  get grandTotal(): Money.Money<string> {
    return this.totals.grandTotal;
  }

  get isSettled(): boolean {
    return Money.isZero(this.balanceDue);
  }
}

export type SettlementSource = Model.PricingState | Model.ReceiptSnapshot;

export interface SettlementOptions {
  readonly rounding?: ReadonlyArray<CashRounding.TenderRounding>;
}

export type SettlementError = PricingError;

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const normalizedAmount = (
  currency: Currency.Currency<string>,
  amount: Money.Money<string>,
): Effect.Effect<
  Money.Money<string>,
  CurrencyMismatchError | InvalidScaleError | InvalidPricingStateError
> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);
    const normalized = yield* Money.add(zero, amount);

    if (Money.isNegative(normalized)) {
      return yield* invalid("tender.amount", "Tender amount must be non-negative");
    }

    return normalized;
  });

const sumMoney = (
  zero: Money.Money<string>,
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.reduce(
    amounts,
    () => zero,
    (total, amount) => Money.add(total, amount),
  );

interface NormalizedTender {
  readonly tender: Tender;
  readonly amount: Money.Money<string>;
}

const normalizeTender = (
  currency: Currency.Currency<string>,
  tender: Tender,
): Effect.Effect<NormalizedTender, PricingError> =>
  Effect.gen(function* () {
    if (Predicate.isTagged(tender, "External") && Str.trim(tender.method).length === 0) {
      return yield* invalid("tender.method", "External tender method must not be blank");
    }

    const amount = yield* normalizedAmount(currency, tender.amount);

    return { tender, amount };
  });

const roundingForCash = (
  cashDue: Money.Money<string>,
  rules: ReadonlyArray<CashRounding.TenderRounding>,
): Effect.Effect<Option.Option<CashRounding.CashRoundingResult>, PricingError> =>
  Effect.gen(function* () {
    const hasCashRule = Option.isSome(CashRounding.resolve(rules, "cash"));

    if (!Money.isPositive(cashDue) || !hasCashRule) {
      return Option.none();
    }

    const result = yield* CashRounding.roundForTender(cashDue, rules, "cash");

    return Option.some(result);
  });

const sourceFx = (source: SettlementSource): Option.Option<Fx.FxSnapshot> =>
  Schema.is(Model.ReceiptSnapshot)(source) ? Option.fromUndefinedOr(source.fx) : Option.none();

const convertTotals = (
  fx: Fx.FxSnapshot,
  totals: Model.Totals,
): Effect.Effect<Model.Totals, PricingError> =>
  Effect.gen(function* () {
    const gross = yield* Fx.toSettlement(fx, totals.gross);
    const discounts = yield* Fx.toSettlement(fx, totals.discounts);
    const fees = yield* Fx.toSettlement(fx, totals.fees);
    const tax = yield* Fx.toSettlement(fx, totals.tax);
    const rounding = yield* Fx.toSettlement(fx, totals.rounding);
    const tip = yield* Fx.toSettlement(fx, totals.tip);
    const grandTotal = yield* Fx.toSettlement(fx, totals.grandTotal);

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

interface SettlementBasis {
  readonly currency: Currency.Currency<string>;
  readonly totals: Model.Totals;
  readonly fx?: Fx.FxSnapshot;
}

const settlementBasis = (source: SettlementSource): Effect.Effect<SettlementBasis, PricingError> =>
  Effect.gen(function* () {
    const totals = yield* Ledger.totals(source);
    const fx = sourceFx(source);

    if (Option.isNone(fx)) {
      return { currency: source.currency, totals };
    }

    const converted = yield* convertTotals(fx.value, totals);

    return {
      currency: fx.value.settlementCurrency,
      totals: converted,
      fx: fx.value,
    };
  });

const makeSettlement = (
  basis: SettlementBasis,
  fields: {
    readonly tenders: ReadonlyArray<Tender>;
    readonly amountPaid: Money.Money<string>;
    readonly balanceDue: Money.Money<string>;
    readonly changeDue: Money.Money<string>;
    readonly cashRoundingDelta: Money.Money<string>;
    readonly rounding: ReadonlyArray<CashRounding.CashRoundingResult>;
  },
): Settlement => {
  const base = {
    currency: basis.currency,
    tenders: fields.tenders,
    totals: basis.totals,
    amountPaid: fields.amountPaid,
    balanceDue: fields.balanceDue,
    changeDue: fields.changeDue,
    cashRoundingDelta: fields.cashRoundingDelta,
    rounding: fields.rounding,
  };

  return basis.fx === undefined
    ? Settlement.make(base)
    : Settlement.make({ ...base, fx: basis.fx });
};

export const settle = (
  source: SettlementSource,
  tenders: ReadonlyArray<Tender>,
  options?: SettlementOptions,
): Effect.Effect<Settlement, SettlementError> =>
  Effect.gen(function* () {
    const basis = yield* settlementBasis(source);
    const totals = basis.totals;
    const zero = yield* Money.zero(basis.currency);

    const entries = yield* Effect.forEach(
      tenders,
      (tender) => normalizeTender(basis.currency, tender),
      { concurrency: 1 },
    );

    const amountPaid = yield* sumMoney(
      zero,
      Array.map(entries, (entry) => entry.amount),
    );

    const cashEntries = Array.filter(entries, (entry) => isCash(entry.tender));

    const nonCashEntries = Array.filter(entries, (entry) => !isCash(entry.tender));

    const cashTotal = yield* sumMoney(
      zero,
      Array.map(cashEntries, (entry) => entry.amount),
    );

    const nonCashTotal = yield* sumMoney(
      zero,
      Array.map(nonCashEntries, (entry) => entry.amount),
    );

    const rawCashRequired = yield* Money.subtract(totals.grandTotal, nonCashTotal);
    const cashRequired = yield* Money.maximum([zero, rawCashRequired]);
    const cashDue = yield* Money.minimum([cashTotal, cashRequired]);
    const rules = options?.rounding ?? [];
    const rounded = yield* roundingForCash(cashDue, rules);

    const cashRoundingDelta = Option.isSome(rounded) ? rounded.value.adjustment : zero;
    const roundingResults = Option.isSome(rounded) ? [rounded.value] : [];

    const effectiveTotal = yield* Money.add(totals.grandTotal, cashRoundingDelta);
    const overpaid = yield* Money.subtract(amountPaid, effectiveTotal);
    const shortfall = yield* Money.subtract(effectiveTotal, amountPaid);
    const changeDue = yield* Money.maximum([zero, overpaid]);
    const balanceDue = yield* Money.maximum([zero, shortfall]);

    return makeSettlement(basis, {
      tenders,
      amountPaid,
      balanceDue,
      changeDue,
      cashRoundingDelta,
      rounding: roundingResults,
    });
  });

export const compute = settle;
