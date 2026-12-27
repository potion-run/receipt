import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { PricingError } from "./Error.ts";
import * as Fx from "./Fx.ts";
import * as Ledger from "./Ledger.ts";
import type * as Model from "./Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact refund allocation
import type * as Currency from "./money/Currency.ts";
import { CurrencyMismatchError } from "./money/Error.ts";
import * as Money from "./money/Money.ts";
import * as Refund from "./Refund.ts";
import type * as Tender from "./Tender.ts";

export interface AccountMap {
  readonly revenue: string;
  readonly contraDiscount: string;
  readonly taxPayable: string;
  readonly fees: string;
  readonly tipsPayable: string;
  readonly roundingVariance: string;
  readonly giftCardLiability: string;
  readonly cash: string;
  readonly cardReceivable: string;
  readonly refunds: string;
  readonly storeCreditLiability?: string;
  readonly loyaltyLiability?: string;
  readonly accountsReceivable?: string;
  readonly externalReceivable?: string;
  readonly externalAccounts?: Readonly<Record<string, string>>;
}

export const defaultAccounts: AccountMap = {
  revenue: "revenue",
  contraDiscount: "contra-discount",
  taxPayable: "tax-payable",
  fees: "fees",
  tipsPayable: "tips-payable",
  roundingVariance: "rounding-variance",
  giftCardLiability: "gift-card-liability",
  cash: "cash",
  cardReceivable: "card-receivable",
  refunds: "refunds",
  storeCreditLiability: "store-credit-liability",
  loyaltyLiability: "loyalty-points-liability",
  accountsReceivable: "accounts-receivable",
};

export class JournalEntry extends Schema.Class<JournalEntry, { readonly brand: unique symbol }>(
  "JournalEntry",
)({
  id: Schema.String,
  reference: Schema.String,
  account: Schema.String,
  debit: Money.Schema,
  credit: Money.Schema,
}) {
  get amount(): Money.Money<string> {
    return Money.isPositive(this.debit) ? this.debit : this.credit;
  }
}

export interface AccountingOptions {
  readonly refund?: Refund.Refund;
  readonly refunds?: ReadonlyArray<Refund.Refund>;
  readonly refundTender?: Tender.Tender;
  readonly refundAccount?: string;
}

export type AccountingInput = AccountingOptions | Refund.Refund | ReadonlyArray<Refund.Refund>;

type PostingSide = "debit" | "credit";

interface PostingDraft {
  readonly id: string;
  readonly reference: string;
  readonly account: string;
  readonly amount: Money.Money<string>;
  readonly positiveSide: PostingSide;
}

const draft = (
  id: string,
  reference: string,
  account: string,
  amount: Money.Money<string>,
  positiveSide: PostingSide,
): PostingDraft => ({ id, reference, account, amount, positiveSide });

const isRefundArray = (value: AccountingInput): value is ReadonlyArray<Refund.Refund> =>
  Array.isArray(value);

const normalizeInput = (input?: AccountingInput): AccountingOptions => {
  if (input === undefined) {
    return {};
  }

  if (isRefundArray(input)) {
    return { refunds: input };
  }

  if (Schema.is(Refund.Refund)(input)) {
    return { refund: input };
  }

  return input;
};

const collectRefunds = (options: AccountingOptions): ReadonlyArray<Refund.Refund> => {
  const refunds = options.refunds ?? [];

  if (options.refund === undefined) {
    return refunds;
  }

  return [options.refund, ...refunds];
};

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

const externalAccount = (method: string, accounts: AccountMap): string => {
  const configured =
    accounts.externalAccounts === undefined
      ? Option.none<string>()
      : Record.get(accounts.externalAccounts, method);

  return Option.getOrElse(configured, () => accounts.externalReceivable ?? accounts.cardReceivable);
};

const tenderAccount = (tender: Tender.Tender, accounts: AccountMap): string =>
  Match.value(tender).pipe(
    Match.tagsExhaustive({
      Cash: () => accounts.cash,
      Card: () => accounts.cardReceivable,
      GiftCard: () => accounts.giftCardLiability,
      StoreCredit: () => accounts.storeCreditLiability ?? accounts.giftCardLiability,
      LoyaltyPoints: () => accounts.loyaltyLiability ?? accounts.giftCardLiability,
      External: (external) => externalAccount(external.method, accounts),
    }),
  );

const payoutAccount = (payoutKind: string, accounts: AccountMap): string =>
  Match.value(payoutKind).pipe(
    Match.when("cash", () => accounts.cash),
    Match.when("card", () => accounts.cardReceivable),
    Match.when("gift-card", () => accounts.giftCardLiability),
    Match.when("store-credit", () => accounts.storeCreditLiability ?? accounts.giftCardLiability),
    Match.when("loyalty-points", () => accounts.loyaltyLiability ?? accounts.giftCardLiability),
    Match.orElse((kind) => externalAccount(kind, accounts)),
  );

const refundPayoutAccount = (
  refund: Refund.Refund,
  options: AccountingOptions,
  accounts: AccountMap,
): string => {
  if (options.refundAccount !== undefined) {
    return options.refundAccount;
  }

  if (options.refundTender !== undefined) {
    return tenderAccount(options.refundTender, accounts);
  }

  return refund.payoutKind === undefined
    ? accounts.cash
    : payoutAccount(refund.payoutKind, accounts);
};

const buildEntries = (
  zero: Money.Money<string>,
  drafts: ReadonlyArray<PostingDraft>,
): ReadonlyArray<JournalEntry> =>
  Array.flatMap(drafts, (entry) => {
    if (Money.isZero(entry.amount)) {
      return [];
    }

    const magnitude = Money.abs(entry.amount);
    const isDebit = Money.isPositive(entry.amount) === (entry.positiveSide === "debit");

    return [
      JournalEntry.make({
        id: entry.id,
        reference: entry.reference,
        account: entry.account,
        debit: isDebit ? magnitude : zero,
        credit: isDebit ? zero : magnitude,
      }),
    ];
  });

const includedTaxTotal = (
  receipt: Model.ReceiptSnapshot,
): Effect.Effect<Money.Money<string>, PricingError> =>
  sumMoney(
    receipt.currency,
    Array.map(
      Array.filter(receipt.taxLines, (taxLine) => taxLine.included),
      (taxLine) => taxLine.amount,
    ),
  );

const taxBelongsToLine = (taxLine: Model.TaxLine, lineId: string): boolean =>
  taxLine.id === lineId || Str.startsWith(`${lineId}:`)(taxLine.id);

const ratioOf = (
  part: Money.Money<string>,
  whole: Money.Money<string>,
): Option.Option<Rational.Rational> => {
  if (!Money.isPositive(part) || !Money.isPositive(whole)) {
    return Option.none();
  }

  const scale = Math.max(part.scale, whole.scale);
  const base = part.currency.base;
  const partScaled = part.amount * base ** BigInt(scale - part.scale);
  const wholeScaled = whole.amount * base ** BigInt(scale - whole.scale);

  if (wholeScaled <= 0n) {
    return Option.none();
  }

  return Option.some(Rational.makeUnsafe(partScaled, wholeScaled));
};

const refundIncludedTax = (
  receipt: Model.ReceiptSnapshot,
  refund: Refund.Refund,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(receipt.currency);

    const lineGrosses = yield* Effect.forEach(receipt.lines, Ledger.lineGross, {
      concurrency: 1,
    });

    const linkedReversals = yield* Effect.forEach(
      refund.lines,
      (refundLine) =>
        Effect.gen(function* () {
          const lineIndex = Array.findFirstIndex(
            receipt.lines,
            (line) => line.id === refundLine.lineId,
          );

          if (Option.isNone(lineIndex)) {
            return zero;
          }

          const originalGross = lineGrosses[lineIndex.value];

          if (originalGross === undefined) {
            return zero;
          }

          const fraction = ratioOf(refundLine.gross, originalGross);

          if (Option.isNone(fraction)) {
            return zero;
          }

          const includedTaxLines = Array.filter(
            receipt.taxLines,
            (taxLine) => taxLine.included && taxBelongsToLine(taxLine, refundLine.lineId),
          );

          if (includedTaxLines.length === 0) {
            return zero;
          }

          const lineIncludedTax = yield* sumMoney(
            receipt.currency,
            Array.map(includedTaxLines, (taxLine) => taxLine.amount),
          );

          if (!Money.isPositive(lineIncludedTax)) {
            return zero;
          }

          return yield* Money.multiply(lineIncludedTax, fraction.value);
        }),
      { concurrency: 1 },
    );

    const genericTaxLines = Array.filter(receipt.taxLines, (taxLine) => {
      if (!taxLine.included) {
        return false;
      }

      return !Array.some(receipt.lines, (line) => taxBelongsToLine(taxLine, line.id));
    });

    if (genericTaxLines.length === 0) {
      return yield* sumMoney(receipt.currency, linkedReversals);
    }

    const genericIncludedTax = yield* sumMoney(
      receipt.currency,
      Array.map(genericTaxLines, (taxLine) => taxLine.amount),
    );

    const refundGross = yield* sumMoney(
      receipt.currency,
      Array.map(refund.lines, (line) => line.gross),
    );

    const receiptFraction = ratioOf(refundGross, receipt.totals.gross);

    if (Option.isNone(receiptFraction)) {
      return yield* sumMoney(receipt.currency, linkedReversals);
    }

    const genericReversal = yield* Money.multiply(genericIncludedTax, receiptFraction.value);

    return yield* sumMoney(receipt.currency, Array.append(linkedReversals, genericReversal));
  });

const refundDrafts = (
  receipt: Model.ReceiptSnapshot,
  refund: Refund.Refund,
  index: number,
  options: AccountingOptions,
  accounts: AccountMap,
): Effect.Effect<ReadonlyArray<PostingDraft>, PricingError> =>
  Effect.gen(function* () {
    const currency = receipt.currency;

    const gross = yield* sumMoney(
      currency,
      Array.map(refund.lines, (line) => line.gross),
    );

    const discounts = yield* sumMoney(
      currency,
      Array.map(refund.lines, (line) => line.discounts),
    );

    const fees = yield* sumMoney(
      currency,
      Array.map(refund.lines, (line) => line.fees),
    );

    const tax = yield* sumMoney(
      currency,
      Array.map(refund.lines, (line) => line.tax),
    );

    const rounding = yield* sumMoney(
      currency,
      Array.map(refund.lines, (line) => line.rounding),
    );

    const tip = yield* sumMoney(
      currency,
      Array.map(refund.lines, (line) => line.tip),
    );

    const includedReversal = yield* refundIncludedTax(receipt, refund);
    const taxReversal = yield* Money.add(tax, includedReversal);

    const afterDiscount = yield* Money.subtract(gross, discounts);
    const withFees = yield* Money.add(afterDiscount, fees);
    const withTax = yield* Money.add(withFees, tax);
    const withRounding = yield* Money.add(withTax, rounding);
    const lineTotal = yield* Money.add(withRounding, tip);
    const residual = yield* Money.subtract(refund.amount, lineTotal);

    const grossRevenue = yield* Money.subtract(gross, includedReversal);
    const refundsAmount = yield* Money.add(grossRevenue, residual);

    const refundTenderAccount = refundPayoutAccount(refund, options, accounts);

    const reference = `refund:${refund.id}`;
    const prefix = `refund.${index}.${refund.id}`;

    return [
      draft(`${prefix}.refunds`, reference, accounts.refunds, refundsAmount, "debit"),
      draft(`${prefix}.contraDiscount`, reference, accounts.contraDiscount, discounts, "credit"),
      draft(`${prefix}.taxPayable`, reference, accounts.taxPayable, taxReversal, "debit"),
      draft(`${prefix}.fees`, reference, accounts.fees, fees, "debit"),
      draft(`${prefix}.tipsPayable`, reference, accounts.tipsPayable, tip, "debit"),
      draft(`${prefix}.roundingVariance`, reference, accounts.roundingVariance, rounding, "debit"),
      draft(`${prefix}.tender`, reference, refundTenderAccount, refund.amount, "credit"),
    ];
  });

const sameCurrency = (left: Currency.Currency<string>, right: Currency.Currency<string>): boolean =>
  left.code === right.code && left.base === right.base && left.exponent === right.exponent;

const convertSettlementMoney = (
  receipt: Model.ReceiptSnapshot,
  settlement: Tender.Settlement,
  amount: Money.Money<string>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    if (sameCurrency(settlement.currency, receipt.currency)) {
      return amount;
    }

    if (receipt.fx === undefined) {
      return yield* CurrencyMismatchError.make({
        expected: receipt.currency.code,
        actual: settlement.currency.code,
      });
    }

    return yield* Fx.toPresentment(receipt.fx, amount);
  });

const balanceConvertedEntries = (
  entries: ReadonlyArray<JournalEntry>,
  zero: Money.Money<string>,
  currency: Currency.Currency<string>,
  accounts: AccountMap,
): Effect.Effect<ReadonlyArray<JournalEntry>, PricingError> =>
  Effect.gen(function* () {
    const debits = yield* sumMoney(
      currency,
      Array.map(entries, (entry) => entry.debit),
    );

    const credits = yield* sumMoney(
      currency,
      Array.map(entries, (entry) => entry.credit),
    );

    const difference = yield* Money.subtract(debits, credits);

    if (Money.isZero(difference)) {
      return entries;
    }

    const adjustments = buildEntries(zero, [
      draft("settlement.fxRounding", "settlement", accounts.roundingVariance, difference, "credit"),
    ]);

    return Array.appendAll(entries, adjustments);
  });

export function toJournalEntries(
  receipt: Model.ReceiptSnapshot,
  settlement: Tender.Settlement,
  accounts: AccountMap,
): Effect.Effect<ReadonlyArray<JournalEntry>, PricingError>;
export function toJournalEntries(
  receipt: Model.ReceiptSnapshot,
  settlement: Tender.Settlement,
  accounts: AccountMap,
  input: AccountingInput,
): Effect.Effect<ReadonlyArray<JournalEntry>, PricingError>;
export function toJournalEntries(
  receipt: Model.ReceiptSnapshot,
  settlement: Tender.Settlement,
  accounts: AccountMap,
  input?: AccountingInput,
): Effect.Effect<ReadonlyArray<JournalEntry>, PricingError> {
  return Effect.gen(function* () {
    const options = normalizeInput(input);
    const zero = yield* Money.zero(receipt.currency);
    const includedTax = yield* includedTaxTotal(receipt);
    const revenue = yield* Money.subtract(receipt.totals.gross, includedTax);
    const receivableAccount = accounts.accountsReceivable ?? accounts.cardReceivable;

    const saleDrafts: ReadonlyArray<PostingDraft> = [
      draft("receipt.revenue", "receipt", accounts.revenue, revenue, "credit"),
      draft(
        "receipt.contraDiscount",
        "receipt",
        accounts.contraDiscount,
        receipt.totals.discounts,
        "debit",
      ),
      draft("receipt.taxPayable", "receipt", accounts.taxPayable, receipt.totals.tax, "credit"),
      draft("receipt.fees", "receipt", accounts.fees, receipt.totals.fees, "credit"),
      draft("receipt.tipsPayable", "receipt", accounts.tipsPayable, receipt.totals.tip, "credit"),
      draft(
        "receipt.roundingVariance",
        "receipt",
        accounts.roundingVariance,
        receipt.totals.rounding,
        "credit",
      ),
    ];

    const convertedTenders = yield* Effect.forEach(
      settlement.tenders,
      (tender, index) =>
        Effect.map(convertSettlementMoney(receipt, settlement, tender.amount), (amount) => ({
          tender,
          index,
          amount,
        })),
      { concurrency: 1 },
    );

    const tenderDrafts = Array.map(convertedTenders, (entry) =>
      draft(
        `settlement.tender.${entry.index}.${entry.tender.id}`,
        "settlement",
        tenderAccount(entry.tender, accounts),
        entry.amount,
        "debit",
      ),
    );

    const changeDue = yield* convertSettlementMoney(receipt, settlement, settlement.changeDue);
    const balanceDue = yield* convertSettlementMoney(receipt, settlement, settlement.balanceDue);

    const cashRoundingDelta = yield* convertSettlementMoney(
      receipt,
      settlement,
      settlement.cashRoundingDelta,
    );

    const settlementDrafts: ReadonlyArray<PostingDraft> = [
      ...tenderDrafts,
      draft("settlement.change", "settlement", accounts.cash, changeDue, "credit"),
      draft("settlement.balanceDue", "settlement", receivableAccount, balanceDue, "debit"),
      draft(
        "settlement.roundingVariance",
        "settlement",
        accounts.roundingVariance,
        cashRoundingDelta,
        "credit",
      ),
    ];

    const refundList = collectRefunds(options);

    const refundGroups = yield* Effect.forEach(
      refundList,
      (refund, index) => refundDrafts(receipt, refund, index, options, accounts),
      { concurrency: 1 },
    );

    const drafts = [...saleDrafts, ...settlementDrafts, ...Array.flatten(refundGroups)];
    const entries = buildEntries(zero, drafts);

    if (sameCurrency(settlement.currency, receipt.currency)) {
      return entries;
    }

    return yield* balanceConvertedEntries(entries, zero, receipt.currency, accounts);
  });
}
