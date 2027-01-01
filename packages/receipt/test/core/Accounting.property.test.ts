import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Accounting from "../../src/Accounting.ts";
import * as CashRounding from "../../src/CashRounding.ts";
import type { PricingError } from "../../src/Error.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import { CAD } from "../../src/money/currencies/CAD.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Refund from "../../src/Refund.ts";
import * as Tax from "../../src/Tax.ts";
import * as Tender from "../../src/Tender.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (amount: bigint, currency: Currency = USD): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, 2));

const accounts: Accounting.AccountMap = {
  revenue: "4000-revenue",
  contraDiscount: "4100-contra-discount",
  taxPayable: "2200-tax-payable",
  fees: "4200-fees",
  tipsPayable: "2300-tips-payable",
  roundingVariance: "5900-rounding-variance",
  giftCardLiability: "2400-gift-card-liability",
  cash: "1000-cash",
  cardReceivable: "1200-card-receivable",
  refunds: "4900-refunds",
  storeCreditLiability: "2500-store-credit-liability",
  loyaltyLiability: "2600-loyalty-points-liability",
  accountsReceivable: "1300-accounts-receivable",
};

interface RawLine {
  readonly unitPrice: bigint;
  readonly quantity: number;
}

interface RawReceipt {
  readonly lines: ReadonlyArray<RawLine>;
  readonly discount: bigint;
  readonly fee: bigint;
  readonly tax: bigint;
  readonly tip: bigint;
  readonly rounding: bigint;
  readonly includedTax: boolean;
}

const makeLine = (
  id: string,
  unitPrice: bigint,
  quantity: number,
  currency: Currency,
): Model.LineItem =>
  Model.LineItem.make({
    id,
    name: id,
    quantity: Count.each(quantity),
    unitPrice: makeMoney(unitPrice, currency),
    modifiers: [],
  });

const buildReceipt = (
  raw: RawReceipt,
  currency: Currency = USD,
): Effect.Effect<Model.ReceiptSnapshot, PricingError> =>
  Effect.gen(function* () {
    const lines = Array.map(raw.lines, (line, index) =>
      makeLine(`line-${index + 1}`, line.unitPrice, line.quantity, currency),
    );

    const adjustments: ReadonlyArray<Model.Adjustment> =
      raw.discount > 0n
        ? [
            Model.Adjustment.make({
              id: "discount-1",
              label: "Discount",
              amount: makeMoney(raw.discount, currency),
            }),
          ]
        : [];

    const taxLines: ReadonlyArray<Model.TaxLine> =
      raw.tax > 0n
        ? [
            Model.TaxLine.make({
              id: "tax-1",
              name: "Tax",
              rate: 0.1,
              base: makeMoney(raw.tax, currency),
              amount: makeMoney(raw.tax, currency),
              included: raw.includedTax,
            }),
          ]
        : [];

    const fees: ReadonlyArray<Model.FeeLine> =
      raw.fee > 0n
        ? [
            Model.FeeLine.make({
              id: "fee-1",
              name: "Fee",
              amount: makeMoney(raw.fee, currency),
              isTaxable: false,
              isDiscountable: false,
            }),
          ]
        : [];

    const tips: ReadonlyArray<Model.TipLine> =
      raw.tip > 0n
        ? [Model.TipLine.make({ id: "tip-1", amount: makeMoney(raw.tip, currency) })]
        : [];

    const rounding: ReadonlyArray<Model.RoundingLine> =
      raw.rounding !== 0n
        ? [
            Model.RoundingLine.make({
              id: "rounding-1",
              amount: makeMoney(raw.rounding, currency),
            }),
          ]
        : [];

    const state = Model.PricingState.make({
      currency,
      lines,
      adjustments,
      taxLines,
      fees,
      tips,
      rounding,
    });

    const totals = yield* Ledger.totals(state);

    return Model.ReceiptSnapshot.make({
      currency,
      lines,
      adjustments,
      taxLines,
      fees,
      tips,
      rounding,
      totals,
    });
  });

const sumSideEntries = (
  entries: ReadonlyArray<Accounting.JournalEntry>,
  side: "debit" | "credit",
  currency: Currency,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(currency);

    return yield* Effect.reduce(
      entries,
      () => zero,
      (total, entry) => Money.add(total, entry[side]),
    );
  });

const sideAmount = (
  entries: ReadonlyArray<Accounting.JournalEntry>,
  account: string,
  side: "debit" | "credit",
): bigint =>
  Array.reduce(
    Array.filter(entries, (entry) => entry.account === account),
    0n,
    (total, entry) => total + (side === "debit" ? entry.debit.amount : entry.credit.amount),
  );

const balanced = (
  entries: ReadonlyArray<Accounting.JournalEntry>,
  currency: Currency = USD,
): Effect.Effect<boolean, PricingError> =>
  Effect.gen(function* () {
    const debits = yield* sumSideEntries(entries, "debit", currency);
    const credits = yield* sumSideEntries(entries, "credit", currency);

    return Money.equal(debits, credits);
  });

const mixedReceiptRaw: RawReceipt = {
  lines: [{ unitPrice: 1000n, quantity: 1 }],
  discount: 100n,
  fee: 50n,
  tax: 90n,
  tip: 25n,
  rounding: 0n,
  includedTax: false,
};

const refundFieldTotal = (
  refund: Refund.Refund,
  field: "gross" | "discounts" | "fees" | "tax" | "rounding" | "tip",
): bigint => Array.reduce(refund.lines, 0n, (total, line) => total + line[field].amount);

type TenderKind = 0 | 1 | 2 | 3 | 4 | 5;

const tenderKinds: ReadonlyArray<TenderKind> = [0, 1, 2, 3, 4, 5];

const kindArb: Arbitrary.Arbitrary<TenderKind> = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
  (index) => tenderKinds[index] ?? 0,
);

const unitPriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 500n, maximum: 5000n })),
);

const quantityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
);

const rawLineArb: Arbitrary.Arbitrary<RawLine> = Arbitrary.map(
  Arbitrary.all([unitPriceArb, quantityArb]),
  ([unitPrice, quantity]) => ({ unitPrice, quantity }),
);

const linesArb = Arbitrary.array(rawLineArb, { minLength: 1, maxLength: 3 });

const discountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 400n })),
);

const feeArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 300n })),
);

const taxArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n })),
);

const tipArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 400n })),
);

const roundingArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -50n, maximum: 50n })),
);

const includedTaxArb = Arbitrary.schema(Schema.Boolean);

const rawReceiptArb: Arbitrary.Arbitrary<RawReceipt> = Arbitrary.map(
  Arbitrary.all([linesArb, discountArb, feeArb, taxArb, tipArb, roundingArb, includedTaxArb]),
  ([lines, discount, fee, tax, tip, rounding, includedTax]) => ({
    lines,
    discount,
    fee,
    tax,
    tip,
    rounding,
    includedTax,
  }),
);

interface RawTender {
  readonly kind: TenderKind;
  readonly amount: bigint;
  readonly points: bigint;
}

const tenderAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 15000n })),
);

const tenderPointsArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n })),
);

const rawTenderArb: Arbitrary.Arbitrary<RawTender> = Arbitrary.map(
  Arbitrary.all([kindArb, tenderAmountArb, tenderPointsArb]),
  ([kind, amount, points]) => ({ kind, amount, points }),
);

const rawTendersArb = Arbitrary.array(rawTenderArb, { minLength: 1, maxLength: 4 });

const makeTender = (raw: RawTender, index: number): Tender.Tender => {
  const id = `tender-${index + 1}`;
  const amount = makeMoney(raw.amount);

  switch (raw.kind) {
    case 0:
      return Tender.Cash.make({ id, amount });
    case 1:
      return Tender.Card.make({ id, amount, reference: `auth-${index + 1}` });
    case 2:
      return Tender.GiftCard.make({ id, amount, code: `gift-${index + 1}` });
    case 3:
      return Tender.StoreCredit.make({ id, amount, accountId: `account-${index + 1}` });
    case 4:
      return Tender.LoyaltyPoints.make({
        id,
        amount,
        points: Count.each(raw.points),
        memberId: `member-${index + 1}`,
      });
    case 5:
      return Tender.External.make({
        id,
        amount,
        method: index % 2 === 0 ? "pix" : "lanka-qr",
      });
  }
};

const roundingIncrements: ReadonlyArray<bigint> = [1n, 5n, 10n, 25n];

const incrementIndexArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: roundingIncrements.length - 1 })),
);

const booleanArb = Arbitrary.schema(Schema.Boolean);

const roundingRulesArb: Arbitrary.Arbitrary<ReadonlyArray<CashRounding.TenderRounding>> =
  Arbitrary.map(Arbitrary.all([booleanArb, incrementIndexArb]), ([enabled, index]) => {
    if (!enabled) {
      return [];
    }

    const increment = roundingIncrements[index] ?? 5n;

    return [CashRounding.rule("cash", makeMoney(increment))];
  });

const refundPercentArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 })),
);

type RefundPayoutKindIndex = 0 | 1 | 2 | 3 | 4 | 5;

const refundPayoutKindIndexes: ReadonlyArray<RefundPayoutKindIndex> = [0, 1, 2, 3, 4, 5];

const refundPayoutKindValues: ReadonlyArray<string> = [
  "legacy",
  "cash",
  "card",
  "gift-card",
  "store-credit",
  "lanka-qr",
];

const refundPayoutKindArb: Arbitrary.Arbitrary<RefundPayoutKindIndex> = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
  (index) => refundPayoutKindIndexes[index] ?? 0,
);

interface AccountingCase {
  readonly receipt: RawReceipt;
  readonly tenders: ReadonlyArray<RawTender>;
  readonly rounding: ReadonlyArray<CashRounding.TenderRounding>;
  readonly refundPercent: number;
  readonly refundPayoutKind: RefundPayoutKindIndex;
}

const accountingCaseArb: Arbitrary.Arbitrary<AccountingCase> = Arbitrary.map(
  Arbitrary.all([
    rawReceiptArb,
    rawTendersArb,
    roundingRulesArb,
    refundPercentArb,
    refundPayoutKindArb,
  ]),
  ([receipt, tenders, rounding, refundPercent, refundPayoutKind]) => ({
    receipt,
    tenders,
    rounding,
    refundPercent,
    refundPayoutKind,
  }),
);

const refundAccountFor = (payoutKind: string): string => {
  if (payoutKind === "legacy" || payoutKind === "cash") {
    return accounts.cash;
  }

  if (payoutKind === "card") {
    return accounts.cardReceivable;
  }

  if (payoutKind === "gift-card") {
    return accounts.giftCardLiability;
  }

  if (payoutKind === "store-credit") {
    return accounts.storeCreditLiability ?? accounts.giftCardLiability;
  }

  if (payoutKind === "loyalty-points") {
    return accounts.loyaltyLiability ?? accounts.giftCardLiability;
  }

  return (
    accounts.externalAccounts?.[payoutKind] ??
    accounts.externalReceivable ??
    accounts.cardReceivable
  );
};

describe("Accounting journal mappings", () => {
  it.effect("maps revenue, contra-discount, tax, fees, tips, and cash/card/gift tenders", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt(mixedReceiptRaw);

      const settlement = yield* Tender.settle(receipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(300n) }),
        Tender.GiftCard.make({ id: "gift-1", amount: makeMoney(300n) }),
        Tender.Cash.make({ id: "cash-1", amount: makeMoney(500n) }),
      ]);

      const entries = yield* Accounting.toJournalEntries(receipt, settlement, accounts);

      expect(sideAmount(entries, accounts.revenue, "credit")).toBe(1000n);
      expect(sideAmount(entries, accounts.contraDiscount, "debit")).toBe(100n);
      expect(sideAmount(entries, accounts.taxPayable, "credit")).toBe(90n);
      expect(sideAmount(entries, accounts.fees, "credit")).toBe(50n);
      expect(sideAmount(entries, accounts.tipsPayable, "credit")).toBe(25n);
      expect(sideAmount(entries, accounts.cardReceivable, "debit")).toBe(300n);
      expect(sideAmount(entries, accounts.giftCardLiability, "debit")).toBe(300n);
      expect(sideAmount(entries, accounts.cash, "debit")).toBe(500n);
      expect(sideAmount(entries, accounts.cash, "credit")).toBe(35n);
      expect(sideAmount(entries, accounts.roundingVariance, "credit")).toBe(0n);
      const balancedResult1 = yield* balanced(entries);
      expect(balancedResult1).toBe(true);
    }),
  );

  it.effect("separates included tax from revenue and credits tax payable", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt({
        lines: [{ unitPrice: 1190n, quantity: 1 }],
        discount: 0n,
        fee: 0n,
        tax: 190n,
        tip: 0n,
        rounding: 0n,
        includedTax: true,
      });

      const settlement = yield* Tender.settle(receipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(1190n) }),
      ]);

      const entries = yield* Accounting.toJournalEntries(receipt, settlement, accounts);

      expect(sideAmount(entries, accounts.revenue, "credit")).toBe(1000n);
      expect(sideAmount(entries, accounts.taxPayable, "credit")).toBe(190n);
      expect(sideAmount(entries, accounts.cardReceivable, "debit")).toBe(1190n);
      const balancedResult2 = yield* balanced(entries);
      expect(balancedResult2).toBe(true);
    }),
  );

  it.effect("reverses included tax per line on mixed-rate partial line refunds", () =>
    Effect.gen(function* () {
      const table = Tax.table(
        [
          Tax.category("standard", [Tax.inclusiveRate("vat-standard", "VAT", 0.2)]),
          Tax.category("reduced", [Tax.inclusiveRate("vat-reduced", "VAT", 0.05)]),
        ],
        "standard",
      );

      const lines: ReadonlyArray<Model.LineItem> = [
        Model.LineItem.make({
          id: "line-1",
          name: "Standard",
          quantity: Count.each(1),
          unitPrice: makeMoney(12000n),
          modifiers: [],
          taxCategory: "standard",
        }),
        Model.LineItem.make({
          id: "line-2",
          name: "Reduced",
          quantity: Count.each(1),
          unitPrice: makeMoney(10500n),
          modifiers: [],
          taxCategory: "reduced",
        }),
      ];

      const state = Model.PricingState.make({
        currency: USD,
        lines,
        adjustments: [],
        taxLines: [],
        fees: [],
        tips: [],
        rounding: [],
      });

      const taxed = yield* Pipeline.evaluate(Tax.rule(table), state);
      const totals = yield* Ledger.totals(taxed);

      const receipt = Model.ReceiptSnapshot.make({
        currency: USD,
        lines: taxed.lines,
        adjustments: taxed.adjustments,
        taxLines: taxed.taxLines,
        fees: taxed.fees,
        tips: taxed.tips,
        rounding: taxed.rounding,
        totals,
      });

      expect(Array.map(taxed.taxLines, (taxLine) => [taxLine.id, taxLine.amount.amount])).toEqual([
        ["line-1:vat-standard", 2000n],
        ["line-2:vat-reduced", 500n],
      ]);

      const settlement = yield* Tender.settle(receipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(22500n) }),
      ]);

      const refund = yield* Refund.line(receipt, "line-2");

      const entries = yield* Accounting.toJournalEntries(receipt, settlement, accounts, { refund });

      const refundEntries = Array.filter(
        entries,
        (entry) => entry.reference === `refund:${refund.id}`,
      );

      expect(sideAmount(refundEntries, accounts.refunds, "debit")).toBe(10000n);
      expect(sideAmount(refundEntries, accounts.taxPayable, "debit")).toBe(500n);
      expect(sideAmount(refundEntries, accounts.cash, "credit")).toBe(10500n);
      const balancedResult3 = yield* balanced(refundEntries);
      expect(balancedResult3).toBe(true);
      const balancedResult4 = yield* balanced(entries);
      expect(balancedResult4).toBe(true);
    }),
  );

  it.effect("maps cash rounding variance and negative receipt rounding", () =>
    Effect.gen(function* () {
      const cashReceipt = yield* buildReceipt(
        {
          lines: [{ unitPrice: 1233n, quantity: 1 }],
          discount: 0n,
          fee: 0n,
          tax: 0n,
          tip: 0n,
          rounding: 0n,
          includedTax: false,
        },
        CAD,
      );

      const settlement = yield* Tender.settle(
        cashReceipt,
        [Tender.Cash.make({ id: "cash-1", amount: makeMoney(2000n, CAD) })],
        { rounding: [CashRounding.rule("cash", makeMoney(5n, CAD))] },
      );

      const cashEntries = yield* Accounting.toJournalEntries(cashReceipt, settlement, accounts);

      expect(sideAmount(cashEntries, accounts.revenue, "credit")).toBe(1233n);
      expect(sideAmount(cashEntries, accounts.roundingVariance, "credit")).toBe(2n);
      expect(sideAmount(cashEntries, accounts.cash, "debit")).toBe(2000n);
      expect(sideAmount(cashEntries, accounts.cash, "credit")).toBe(765n);
      const balancedResult5 = yield* balanced(cashEntries, CAD);
      expect(balancedResult5).toBe(true);

      const roundedReceipt = yield* buildReceipt({
        lines: [{ unitPrice: 1000n, quantity: 1 }],
        discount: 0n,
        fee: 0n,
        tax: 0n,
        tip: 0n,
        rounding: -11n,
        includedTax: false,
      });

      const roundedSettlement = yield* Tender.settle(roundedReceipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(989n) }),
      ]);

      const roundedEntries = yield* Accounting.toJournalEntries(
        roundedReceipt,
        roundedSettlement,
        accounts,
      );

      expect(sideAmount(roundedEntries, accounts.roundingVariance, "debit")).toBe(11n);
      const balancedResult6 = yield* balanced(roundedEntries);
      expect(balancedResult6).toBe(true);
    }),
  );

  it.effect("reverses sale accounts through refunds on partial refunds", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt(mixedReceiptRaw);

      const settlement = yield* Tender.settle(receipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(1065n) }),
      ]);

      const refund = yield* Refund.partial(receipt, makeMoney(500n));

      const entries = yield* Accounting.toJournalEntries(receipt, settlement, accounts, { refund });

      const refundEntries = Array.filter(
        entries,
        (entry) => entry.reference === `refund:${refund.id}`,
      );

      expect(sideAmount(refundEntries, accounts.refunds, "debit")).toBe(
        refundFieldTotal(refund, "gross"),
      );
      expect(sideAmount(refundEntries, accounts.contraDiscount, "credit")).toBe(
        refundFieldTotal(refund, "discounts"),
      );
      expect(sideAmount(refundEntries, accounts.taxPayable, "debit")).toBe(
        refundFieldTotal(refund, "tax"),
      );
      expect(sideAmount(refundEntries, accounts.fees, "debit")).toBe(
        refundFieldTotal(refund, "fees"),
      );
      expect(sideAmount(refundEntries, accounts.tipsPayable, "debit")).toBe(
        refundFieldTotal(refund, "tip"),
      );
      expect(sideAmount(refundEntries, accounts.cash, "credit")).toBe(refund.amount.amount);
      const balancedResult7 = yield* balanced(refundEntries);
      expect(balancedResult7).toBe(true);
      const balancedResult8 = yield* balanced(entries);
      expect(balancedResult8).toBe(true);
    }),
  );

  it.effect(
    "routes external tenders through external accounts without touching loyalty liability",
    () =>
      Effect.gen(function* () {
        const receipt = yield* buildReceipt(mixedReceiptRaw);

        const settlement = yield* Tender.settle(receipt, [
          Tender.Cash.make({ id: "cash-1", amount: makeMoney(100n) }),
          Tender.External.make({ id: "external-upi", method: "upi", amount: makeMoney(200n) }),
          Tender.External.make({ id: "external-pix", method: "pix", amount: makeMoney(300n) }),
        ]);

        const configured: Accounting.AccountMap = {
          ...accounts,
          externalReceivable: "1400-external-receivable",
          externalAccounts: { pix: "1410-pix-clearing" },
        };

        const entries = yield* Accounting.toJournalEntries(receipt, settlement, configured);

        expect(sideAmount(entries, "1410-pix-clearing", "debit")).toBe(300n);
        expect(sideAmount(entries, "1400-external-receivable", "debit")).toBe(200n);
        expect(sideAmount(entries, accounts.cardReceivable, "debit")).toBe(0n);
        expect(sideAmount(entries, "2600-loyalty-points-liability", "debit")).toBe(0n);
        const balancedResult9 = yield* balanced(entries);
        expect(balancedResult9).toBe(true);

        const receivableFallback: Accounting.AccountMap = {
          ...accounts,
          externalReceivable: "1400-external-receivable",
        };

        const fallbackEntries = yield* Accounting.toJournalEntries(
          receipt,
          settlement,
          receivableFallback,
        );

        expect(sideAmount(fallbackEntries, "1400-external-receivable", "debit")).toBe(500n);
        expect(sideAmount(fallbackEntries, accounts.cardReceivable, "debit")).toBe(0n);
        const balancedResult10 = yield* balanced(fallbackEntries);
        expect(balancedResult10).toBe(true);

        const cardEntries = yield* Accounting.toJournalEntries(receipt, settlement, accounts);

        expect(sideAmount(cardEntries, accounts.cardReceivable, "debit")).toBe(500n);
        expect(sideAmount(cardEntries, "2600-loyalty-points-liability", "debit")).toBe(0n);
        const balancedResult11 = yield* balanced(cardEntries);
        expect(balancedResult11).toBe(true);
      }),
  );

  it.effect("resolves refund payout accounts from payoutKind unless overridden", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt(mixedReceiptRaw);

      const settlement = yield* Tender.settle(receipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(1065n) }),
      ]);

      const payoutAccounts: Accounting.AccountMap = {
        ...accounts,
        externalReceivable: "1400-external-receivable",
        externalAccounts: { "lanka-qr": "1420-qr-clearing" },
      };

      const makePayoutRefund = (payoutKind: string) =>
        payoutKind === "legacy"
          ? Refund.partial(receipt, makeMoney(500n))
          : Refund.partial(receipt, makeMoney(500n), { payoutKind });

      const cases: ReadonlyArray<readonly [string, string]> = [
        ["legacy", accounts.cash],
        ["cash", accounts.cash],
        ["card", accounts.cardReceivable],
        ["gift-card", accounts.giftCardLiability],
        ["store-credit", accounts.storeCreditLiability ?? accounts.giftCardLiability],
        ["loyalty-points", accounts.loyaltyLiability ?? accounts.giftCardLiability],
        ["lanka-qr", "1420-qr-clearing"],
        ["bank-transfer", "1400-external-receivable"],
      ];

      for (const [payoutKind, expectedAccount] of cases) {
        const refund = yield* makePayoutRefund(payoutKind);

        const entries = yield* Accounting.toJournalEntries(receipt, settlement, payoutAccounts, {
          refund,
        });

        const refundEntries = Array.filter(
          entries,
          (entry) => entry.reference === `refund:${refund.id}`,
        );

        const tenderEntries = Array.filter(refundEntries, (entry) =>
          Str.endsWith(".tender")(entry.id),
        );

        expect(tenderEntries).toHaveLength(1);
        expect(tenderEntries[0]?.account).toBe(expectedAccount);
        expect(tenderEntries[0]?.credit.amount).toBe(500n);
        const balancedResult12 = yield* balanced(refundEntries);
        expect(balancedResult12).toBe(true);
      }

      const externalRefund = yield* makePayoutRefund("bank-transfer");

      const fallbackEntries = yield* Accounting.toJournalEntries(receipt, settlement, accounts, {
        refund: externalRefund,
      });

      const fallbackRefundEntries = Array.filter(
        fallbackEntries,
        (entry) => entry.reference === `refund:${externalRefund.id}`,
      );

      const fallbackTender = Array.filter(fallbackRefundEntries, (entry) =>
        Str.endsWith(".tender")(entry.id),
      );

      expect(fallbackTender[0]?.account).toBe(accounts.cardReceivable);

      const overriddenRefund = yield* makePayoutRefund("card");

      const overrideEntries = yield* Accounting.toJournalEntries(
        receipt,
        settlement,
        payoutAccounts,
        {
          refund: overriddenRefund,
          refundAccount: "9999-explicit-refund",
        },
      );

      const overrideRefundEntries = Array.filter(
        overrideEntries,
        (entry) => entry.reference === `refund:${overriddenRefund.id}`,
      );

      const overrideTender = Array.filter(overrideRefundEntries, (entry) =>
        Str.endsWith(".tender")(entry.id),
      );

      expect(overrideTender[0]?.account).toBe("9999-explicit-refund");
    }),
  );

  it.effect("round-trips journal entries and exposes their side amount", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt(mixedReceiptRaw);

      const settlement = yield* Tender.settle(receipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(1065n) }),
      ]);

      const entries = yield* Accounting.toJournalEntries(receipt, settlement, accounts);

      const first = entries[0];

      expect(first).toBeDefined();

      if (first === undefined) {
        return;
      }

      const encoded = yield* Schema.encodeEffect(Accounting.JournalEntry)(first);
      const decoded = yield* Schema.decodeEffect(Accounting.JournalEntry)(encoded);

      expect(Equal.equals(decoded, first)).toBe(true);
      expect(
        Money.equal(first.amount, Money.isPositive(first.debit) ? first.debit : first.credit),
      ).toBe(true);
    }),
  );
});

describe("Accounting property invariants", () => {
  it.effect.prop(
    "balances receipts, multi-tender settlements, and partial refunds",
    { raw: accountingCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const receipt = yield* buildReceipt(raw.receipt);
        const tenders = Array.map(raw.tenders, (tender, index) => makeTender(tender, index));
        const settlement = yield* Tender.settle(receipt, tenders, { rounding: raw.rounding });
        const entries = yield* Accounting.toJournalEntries(receipt, settlement, accounts);

        const isBalanced = yield* balanced(entries);

        const everyEntryOneSided = Array.every(
          entries,
          (entry) => Money.isZero(entry.debit) !== Money.isZero(entry.credit),
        );

        const paid = receipt.totals.grandTotal;
        const scaled = (paid.amount * BigInt(raw.refundPercent)) / 100n;
        const amountValue = scaled > 0n ? scaled : 1n;
        const partialAmount = yield* Money.make(USD, amountValue, paid.scale);

        const refundPayoutKind = refundPayoutKindValues[raw.refundPayoutKind] ?? "legacy";

        const refund =
          refundPayoutKind === "legacy"
            ? yield* Refund.partial(receipt, partialAmount)
            : yield* Refund.partial(receipt, partialAmount, { payoutKind: refundPayoutKind });

        const refundEntries = yield* Accounting.toJournalEntries(
          receipt,
          settlement,
          accounts,
          refund,
        );

        const refundOnly = Array.filter(
          refundEntries,
          (entry) => entry.reference === `refund:${refund.id}`,
        );

        const refundTenderEntries = Array.filter(refundOnly, (entry) =>
          Str.endsWith(".tender")(entry.id),
        );

        const refundAccountMatches =
          refundTenderEntries.length === 1 &&
          refundTenderEntries[0]?.account === refundAccountFor(refundPayoutKind) &&
          refundTenderEntries[0]?.credit.amount === refund.amount.amount;

        const externalTendersMatch = Array.every(raw.tenders, (rawTender, index) => {
          if (rawTender.kind !== 5) {
            return true;
          }

          const entryId = `settlement.tender.${index}.tender-${index + 1}`;
          const matching = Array.filter(entries, (entry) => entry.id === entryId);

          if (rawTender.amount === 0n) {
            return matching.length === 0;
          }

          return matching.length === 1 && matching[0]?.account === accounts.cardReceivable;
        });

        const refundBalanced = yield* balanced(refundOnly);
        const allBalanced = yield* balanced(refundEntries);

        return (
          entries.length > 0 &&
          isBalanced &&
          everyEntryOneSided &&
          refundAccountMatches &&
          externalTendersMatch &&
          refundBalanced &&
          allBalanced &&
          refund.amount.amount > 0n
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-accounting" } },
  );
});
