import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import type { PricingError } from "../../src/Error.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Refund from "../../src/Refund.ts";
import * as ShiftReport from "../../src/ShiftReport.ts";
import * as Tender from "../../src/Tender.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

interface RawTaxLine {
  readonly rateId: string;
  readonly rate: number;
  readonly base: bigint;
  readonly amount: bigint;
  readonly included: boolean;
}

interface RawReceipt {
  readonly unitPrice: bigint;
  readonly quantity: number;
  readonly discount: bigint;
  readonly fee: bigint;
  readonly tip: bigint;
  readonly rounding: bigint;
  readonly taxLines: ReadonlyArray<RawTaxLine>;
}

type RawTenderKind = 0 | 1 | 2 | 3 | 4;

interface RawTender {
  readonly kind: RawTenderKind;
  readonly amount: bigint;
  readonly points: bigint;
}

interface DrawerCase {
  readonly openingFloat: bigint;
  readonly payIns: ReadonlyArray<bigint>;
  readonly payOuts: ReadonlyArray<bigint>;
  readonly cashDrops: ReadonlyArray<bigint>;
  readonly countedCash: bigint;
}

interface ShiftCase {
  readonly receipts: ReadonlyArray<RawReceipt>;
  readonly settlements: ReadonlyArray<ReadonlyArray<RawTender>>;
  readonly refundAmounts: ReadonlyArray<bigint>;
  readonly drawer: DrawerCase;
}

const buildReceipt = (raw: RawReceipt): Effect.Effect<Model.ReceiptSnapshot, PricingError> =>
  Effect.gen(function* () {
    const lines: ReadonlyArray<Model.LineItem> = [
      Model.LineItem.make({
        id: "line-1",
        name: "Item",
        quantity: Count.each(raw.quantity),
        unitPrice: makeMoney(raw.unitPrice),
        modifiers: [],
      }),
    ];

    const adjustments: ReadonlyArray<Model.Adjustment> =
      raw.discount > 0n
        ? [
            Model.Adjustment.make({
              id: "discount-1",
              label: "Discount",
              amount: makeMoney(raw.discount),
            }),
          ]
        : [];

    const taxLines: ReadonlyArray<Model.TaxLine> = Array.map(raw.taxLines, (taxLine) =>
      Model.TaxLine.make({
        id: `line-1:${taxLine.rateId}`,
        name: taxLine.rateId,
        rate: taxLine.rate,
        base: makeMoney(taxLine.base),
        amount: makeMoney(taxLine.amount),
        included: taxLine.included,
      }),
    );

    const fees: ReadonlyArray<Model.FeeLine> =
      raw.fee > 0n
        ? [
            Model.FeeLine.make({
              id: "fee-1",
              name: "Fee",
              amount: makeMoney(raw.fee),
              isTaxable: false,
              isDiscountable: false,
            }),
          ]
        : [];

    const tips: ReadonlyArray<Model.TipLine> =
      raw.tip > 0n ? [Model.TipLine.make({ id: "tip-1", amount: makeMoney(raw.tip) })] : [];

    const rounding: ReadonlyArray<Model.RoundingLine> =
      raw.rounding !== 0n
        ? [
            Model.RoundingLine.make({
              id: "rounding-1",
              amount: makeMoney(raw.rounding),
            }),
          ]
        : [];

    const state = Model.PricingState.make({
      currency: USD,
      lines,
      adjustments,
      taxLines,
      fees,
      tips,
      rounding,
    });

    const totals = yield* Ledger.totals(state);

    return Model.ReceiptSnapshot.make({
      currency: USD,
      lines,
      adjustments,
      taxLines,
      fees,
      tips,
      rounding,
      totals,
    });
  });

const makeTender = (raw: RawTender, suffix: string): Tender.Tender => {
  const id = `tender-${suffix}`;
  const amount = makeMoney(raw.amount);

  switch (raw.kind) {
    case 0:
      return Tender.Cash.make({ id, amount });
    case 1:
      return Tender.Card.make({ id, amount, reference: `auth-${suffix}` });
    case 2:
      return Tender.GiftCard.make({ id, amount, code: `gift-${suffix}` });
    case 3:
      return Tender.StoreCredit.make({ id, amount, accountId: `account-${suffix}` });
    case 4:
      return Tender.LoyaltyPoints.make({
        id,
        amount,
        points: Count.each(raw.points),
        memberId: `member-${suffix}`,
      });
  }
};

const makeRefund = (amount: bigint, index: number): Refund.Refund => {
  const value = makeMoney(amount);
  const zero = makeMoney(0n);

  const line = Refund.RefundLine.make({
    lineId: `line-${index + 1}`,
    gross: value,
    discounts: zero,
    fees: zero,
    tax: zero,
    rounding: zero,
    tip: zero,
    amount: value,
  });

  return Refund.Refund.make({
    id: `refund-${index + 1}`,
    lines: [line],
    amount: value,
  });
};

const settlementBasisRaw: RawReceipt = {
  unitPrice: 1000n,
  quantity: 1,
  discount: 0n,
  fee: 0n,
  tip: 0n,
  rounding: 0n,
  taxLines: [],
};

const buildShift = (raw: ShiftCase): Effect.Effect<ShiftReport.ShiftInput, PricingError> =>
  Effect.gen(function* () {
    const receipts = yield* Effect.forEach(raw.receipts, buildReceipt, { concurrency: 1 });
    const settlementBasis = yield* buildReceipt(settlementBasisRaw);

    const settlements = yield* Effect.forEach(
      raw.settlements,
      (group, index) =>
        Effect.gen(function* () {
          const tenders = Array.map(group, (tender, tenderIndex) =>
            makeTender(tender, `${index + 1}-${tenderIndex + 1}`),
          );

          return yield* Tender.settle(settlementBasis, tenders);
        }),
      { concurrency: 1 },
    );

    const refunds = Array.map(raw.refundAmounts, (amount, index) => makeRefund(amount, index));

    const opening = ShiftReport.OpeningFloat.make({
      id: "opening-float",
      amount: makeMoney(raw.drawer.openingFloat),
    });

    const payInEvents = Array.map(raw.drawer.payIns, (amount, index) =>
      ShiftReport.PayIn.make({ id: `pay-in-${index + 1}`, amount: makeMoney(amount) }),
    );

    const payOutEvents = Array.map(raw.drawer.payOuts, (amount, index) =>
      ShiftReport.PayOut.make({ id: `pay-out-${index + 1}`, amount: makeMoney(amount) }),
    );

    const cashDropEvents = Array.map(raw.drawer.cashDrops, (amount, index) =>
      ShiftReport.CashDrop.make({ id: `cash-drop-${index + 1}`, amount: makeMoney(amount) }),
    );

    const drawerEvents: ReadonlyArray<ShiftReport.DrawerEvent> = [
      opening,
      ...payInEvents,
      ...payOutEvents,
      ...cashDropEvents,
    ];

    return ShiftReport.ShiftInput.make({
      currency: USD,
      receipts,
      settlements,
      refunds,
      drawerEvents,
      countedCash: makeMoney(raw.drawer.countedCash),
    });
  });

const unitPriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 100n, maximum: 5000n })),
);

const quantityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
);

const discountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 400n })),
);

const feeArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 300n })),
);

const tipArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 400n })),
);

const roundingArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -50n, maximum: 50n })),
);

const taxRateIndexArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
);

const rawTaxLineArb: Arbitrary.Arbitrary<RawTaxLine> = Arbitrary.map(
  Arbitrary.all([
    taxRateIndexArb,
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n }))),
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n }))),
    Arbitrary.schema(Schema.Boolean),
  ]),
  ([rateIndex, base, amount, included]) => ({
    rateId: rateIndex === 0 ? "vat-standard" : "vat-reduced",
    rate: rateIndex === 0 ? 0.05 : 0.2,
    base,
    amount,
    included,
  }),
);

const rawTaxLinesArb = Arbitrary.array(rawTaxLineArb, { minLength: 0, maxLength: 2 });

const rawReceiptArb: Arbitrary.Arbitrary<RawReceipt> = Arbitrary.map(
  Arbitrary.all([
    unitPriceArb,
    quantityArb,
    discountArb,
    feeArb,
    tipArb,
    roundingArb,
    rawTaxLinesArb,
  ]),
  ([unitPrice, quantity, discount, fee, tip, rounding, taxLines]) => ({
    unitPrice,
    quantity,
    discount,
    fee,
    tip,
    rounding,
    taxLines,
  }),
);

const rawReceiptsArb = Arbitrary.array(rawReceiptArb, { minLength: 2, maxLength: 3 });

const tenderKinds: ReadonlyArray<RawTenderKind> = [0, 1, 2, 3, 4];

const rawTenderKindArb: Arbitrary.Arbitrary<RawTenderKind> = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))),
  (index) => tenderKinds[index] ?? 0,
);

const rawTenderArb: Arbitrary.Arbitrary<RawTender> = Arbitrary.map(
  Arbitrary.all([
    rawTenderKindArb,
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n }))),
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n }))),
  ]),
  ([kind, amount, points]) => ({ kind, amount, points }),
);

const rawTenderGroupArb = Arbitrary.array(rawTenderArb, { minLength: 1, maxLength: 3 });

const rawSettlementsArb = Arbitrary.array(rawTenderGroupArb, { minLength: 1, maxLength: 2 });

const refundAmountsArb = Arbitrary.array(
  Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 1000n }))),
  { minLength: 0, maxLength: 2 },
);

const amountListArb = Arbitrary.array(
  Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 1000n }))),
  { minLength: 0, maxLength: 2 },
);

const drawerCaseArb: Arbitrary.Arbitrary<DrawerCase> = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 20000n }))),
    amountListArb,
    amountListArb,
    amountListArb,
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 30000n }))),
  ]),
  ([openingFloat, payIns, payOuts, cashDrops, countedCash]) => ({
    openingFloat,
    payIns,
    payOuts,
    cashDrops,
    countedCash,
  }),
);

const shiftCaseArb: Arbitrary.Arbitrary<ShiftCase> = Arbitrary.map(
  Arbitrary.all([rawReceiptsArb, rawSettlementsArb, refundAmountsArb, drawerCaseArb]),
  ([receipts, settlements, refundAmounts, drawer]) => ({
    receipts,
    settlements,
    refundAmounts,
    drawer,
  }),
);

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 40,
      seed: "recipt-shift-report",
    }),
  );

  expect(result._tag).toBe("Passed");
};

const totalOf = (values: ReadonlyArray<bigint>): bigint =>
  Array.reduce(values, 0n, (total, value) => total + value);

const flowTenderKinds: ReadonlyArray<0 | 1 | 2 | 3 | 4> = [0, 1, 2, 3, 4];

const flowRefundKinds: ReadonlyArray<string> = ["legacy", "cash", "card", "gift-card", "lanka-qr"];

const flowTenderKindArb = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))),
  (index) => flowTenderKinds[index] ?? 0,
);

const flowRefundKindArb = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))),
  (index) => flowRefundKinds[index],
);

const flowTenderAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 15000n })),
);

const flowRefundAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n })),
);

const flowTenderArb = Arbitrary.map(
  Arbitrary.all([flowTenderKindArb, flowTenderAmountArb]),
  ([kind, amount]) => ({ kind, amount }),
);

const flowRefundArb = Arbitrary.map(
  Arbitrary.all([flowRefundKindArb, flowRefundAmountArb]),
  ([payoutKind, amount]) => ({ payoutKind, amount }),
);

interface CashFlowCase {
  readonly tenders: ReadonlyArray<{
    readonly kind: 0 | 1 | 2 | 3 | 4;
    readonly amount: bigint;
  }>;
  readonly refunds: ReadonlyArray<{
    readonly payoutKind: string;
    readonly amount: bigint;
  }>;
  readonly openingFloat: bigint;
  readonly payIns: ReadonlyArray<bigint>;
  readonly payOuts: ReadonlyArray<bigint>;
  readonly cashDrops: ReadonlyArray<bigint>;
  readonly countedCash: bigint;
}

const cashFlowCaseArb: Arbitrary.Arbitrary<CashFlowCase> = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.array(flowTenderArb, { minLength: 1, maxLength: 4 }),
    Arbitrary.array(flowRefundArb, { minLength: 0, maxLength: 3 }),
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 20000n }))),
    amountListArb,
    amountListArb,
    amountListArb,
    Arbitrary.schema(Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 30000n }))),
  ]),
  ([tenders, refunds, openingFloat, payIns, payOuts, cashDrops, countedCash]) => ({
    tenders,
    refunds,
    openingFloat,
    payIns,
    payOuts,
    cashDrops,
    countedCash,
  }),
);

const flowTenderKindOf = (kind: CashFlowCase["tenders"][number]["kind"]): string => {
  switch (kind) {
    case 0:
      return "cash";
    case 1:
      return "card";
    case 2:
      return "pix";
    case 3:
      return "upi";
    case 4:
      return "lanka-qr";
  }
};

const makeFlowTender = (raw: CashFlowCase["tenders"][number], index: number): Tender.Tender => {
  const id = `flow-tender-${index + 1}`;
  const amount = makeMoney(raw.amount);

  switch (raw.kind) {
    case 0:
      return Tender.Cash.make({ id, amount });
    case 1:
      return Tender.Card.make({ id, amount });
    case 2:
      return Tender.External.make({ id, amount, method: "pix" });
    case 3:
      return Tender.External.make({ id, amount, method: "upi" });
    case 4:
      return Tender.External.make({ id, amount, method: "lanka-qr" });
  }
};

const makeFlowRefund = (raw: CashFlowCase["refunds"][number], index: number): Refund.Refund => {
  const base = makeRefund(raw.amount, index);

  return raw.payoutKind === "legacy" ? base : Refund.withPayoutKind(base, raw.payoutKind);
};

const buildCashFlowSummary = (
  raw: CashFlowCase,
): Effect.Effect<ShiftReport.ShiftSummary, PricingError> =>
  Effect.gen(function* () {
    const receipt = yield* buildReceipt({
      unitPrice: 10000n,
      quantity: 1,
      discount: 0n,
      fee: 0n,
      tip: 0n,
      rounding: 0n,
      taxLines: [],
    });

    const tenders = Array.map(raw.tenders, (tender, index) => makeFlowTender(tender, index));
    const settlement = yield* Tender.settle(receipt, tenders);
    const refunds = Array.map(raw.refunds, (refund, index) => makeFlowRefund(refund, index));

    const drawerEvents: ReadonlyArray<ShiftReport.DrawerEvent> = [
      ShiftReport.OpeningFloat.make({ id: "opening-float", amount: makeMoney(raw.openingFloat) }),
      ...Array.map(raw.payIns, (amount, index) =>
        ShiftReport.PayIn.make({ id: `pay-in-${index + 1}`, amount: makeMoney(amount) }),
      ),
      ...Array.map(raw.payOuts, (amount, index) =>
        ShiftReport.PayOut.make({ id: `pay-out-${index + 1}`, amount: makeMoney(amount) }),
      ),
      ...Array.map(raw.cashDrops, (amount, index) =>
        ShiftReport.CashDrop.make({ id: `cash-drop-${index + 1}`, amount: makeMoney(amount) }),
      ),
    ];

    const input = ShiftReport.ShiftInput.make({
      currency: USD,
      receipts: [receipt],
      settlements: [settlement],
      refunds,
      drawerEvents,
      countedCash: makeMoney(raw.countedCash),
    });

    return yield* ShiftReport.summarize(input);
  });

describe("ShiftReport", () => {
  it("summarizes mixed receipts, settlements, refunds, and drawer events", () => {
    const input = Effect.runSync(
      buildShift({
        receipts: [
          {
            unitPrice: 1000n,
            quantity: 2,
            discount: 100n,
            fee: 50n,
            tip: 25n,
            rounding: 0n,
            taxLines: [
              {
                rateId: "vat-standard",
                rate: 0.2,
                base: 2000n,
                amount: 400n,
                included: false,
              },
            ],
          },
          {
            unitPrice: 500n,
            quantity: 1,
            discount: 0n,
            fee: 0n,
            tip: 0n,
            rounding: 0n,
            taxLines: [
              {
                rateId: "vat-reduced",
                rate: 0.05,
                base: 500n,
                amount: 25n,
                included: true,
              },
              {
                rateId: "vat-standard",
                rate: 0.2,
                base: 500n,
                amount: 100n,
                included: false,
              },
            ],
          },
        ],
        settlements: [
          [{ kind: 0, amount: 2000n, points: 0n }],
          [{ kind: 1, amount: 500n, points: 0n }],
        ],
        refundAmounts: [50n],
        drawer: {
          openingFloat: 1000n,
          payIns: [200n],
          payOuts: [100n],
          cashDrops: [300n],
          countedCash: 1750n,
        },
      }),
    );

    const summary = Effect.runSync(ShiftReport.summarize(input));

    expect(summary.receiptCount).toBe(2);
    expect(summary.receiptTotals.grandTotal.amount).toBe(2975n);
    expect(Array.map(summary.taxTotals, (tax) => [tax.rateId, tax.amount.amount])).toEqual([
      ["vat-reduced", 25n],
      ["vat-standard", 500n],
    ]);
    expect(
      Array.map(summary.tenderTotals, (tender) => [tender.kind, tender.amount.amount]),
    ).toEqual([
      ["cash", 2000n],
      ["card", 500n],
      ["gift-card", 0n],
      ["store-credit", 0n],
      ["loyalty-points", 0n],
    ]);
    expect(summary.expectedCashDrawer.amount).toBe(1750n);
    expect(summary.overShortVariance.amount).toBe(0n);
  });

  it("reconciles expected cash and over/short variance for arbitrary shifts", () => {
    runProperty(shiftCaseArb, (raw) =>
      Effect.gen(function* () {
        const input = yield* buildShift(raw);
        const summary = yield* ShiftReport.summarize(input);

        const plusOpening = yield* Money.add(summary.openingFloat, summary.cashReceived);
        const minusChange = yield* Money.subtract(plusOpening, summary.cashChange);
        const minusRefund = yield* Money.subtract(minusChange, summary.cashRefunded);
        const plusPayIns = yield* Money.add(minusRefund, summary.payIns);
        const minusPayOuts = yield* Money.subtract(plusPayIns, summary.payOuts);
        const expected = yield* Money.subtract(minusPayOuts, summary.cashDrops);

        const expectedVariance = yield* Money.subtract(
          summary.countedCash,
          summary.expectedCashDrawer,
        );

        return (
          Money.equal(summary.expectedCashDrawer, expected) &&
          Money.equal(summary.overShortVariance, expectedVariance) &&
          summary.openingFloat.amount === raw.drawer.openingFloat &&
          summary.payIns.amount === totalOf(raw.drawer.payIns) &&
          summary.payOuts.amount === totalOf(raw.drawer.payOuts) &&
          summary.cashDrops.amount === totalOf(raw.drawer.cashDrops) &&
          summary.cashRefunded.amount === totalOf(raw.refundAmounts) &&
          summary.countedCash.amount === raw.drawer.countedCash
        );
      }),
    );
  });

  it("deducts only cash refunds from the expected cash drawer", () => {
    const buildSummary = (payoutKind: string): ShiftReport.ShiftSummary =>
      Effect.runSync(
        Effect.gen(function* () {
          const receipt = yield* buildReceipt({
            unitPrice: 8000n,
            quantity: 1,
            discount: 0n,
            fee: 0n,
            tip: 0n,
            rounding: 0n,
            taxLines: [],
          });

          const settlement = yield* Tender.settle(receipt, [
            Tender.Cash.make({ id: "cash-1", amount: makeMoney(10000n) }),
          ]);

          const refund = yield* Refund.partial(receipt, makeMoney(3000n));

          const refundWithKind =
            payoutKind === "legacy" ? refund : Refund.withPayoutKind(refund, payoutKind);

          return yield* ShiftReport.summarize(
            ShiftReport.ShiftInput.make({
              currency: USD,
              receipts: [receipt],
              settlements: [settlement],
              refunds: [refundWithKind],
              drawerEvents: [
                ShiftReport.OpeningFloat.make({
                  id: "opening-float",
                  amount: makeMoney(10000n),
                }),
              ],
              countedCash: makeMoney(10000n),
            }),
          );
        }),
      );

    const cardSummary = buildSummary("card");
    expect(cardSummary.refundTotal.amount).toBe(3000n);
    expect(cardSummary.cashRefunded.amount).toBe(0n);
    expect(cardSummary.nonCashRefunded.amount).toBe(3000n);
    expect(cardSummary.expectedCashDrawer.amount).toBe(18000n);

    const cashSummary = buildSummary("cash");
    expect(cashSummary.cashRefunded.amount).toBe(3000n);
    expect(cashSummary.nonCashRefunded.amount).toBe(0n);
    expect(cashSummary.expectedCashDrawer.amount).toBe(15000n);

    const legacySummary = buildSummary("legacy");
    expect(legacySummary.cashRefunded.amount).toBe(3000n);
    expect(legacySummary.nonCashRefunded.amount).toBe(0n);
    expect(legacySummary.expectedCashDrawer.amount).toBe(15000n);
  });

  it("groups external tenders by method after built-in tender kinds", () => {
    const receipt = Effect.runSync(buildReceipt(settlementBasisRaw));

    const settlement = Effect.runSync(
      Tender.settle(receipt, [
        Tender.External.make({ id: "ext-upi", method: "upi", amount: makeMoney(200n) }),
        Tender.Cash.make({ id: "cash-1", amount: makeMoney(100n) }),
        Tender.External.make({ id: "ext-pix", method: "pix", amount: makeMoney(300n) }),
        Tender.External.make({ id: "ext-pix-2", method: "pix", amount: makeMoney(100n) }),
      ]),
    );

    const summary = Effect.runSync(
      ShiftReport.summarize(
        ShiftReport.ShiftInput.make({
          currency: USD,
          settlements: [settlement],
        }),
      ),
    );

    expect(
      Array.map(summary.tenderTotals, (tender) => [tender.kind, tender.amount.amount]),
    ).toEqual([
      ["cash", 100n],
      ["card", 0n],
      ["gift-card", 0n],
      ["store-credit", 0n],
      ["loyalty-points", 0n],
      ["pix", 400n],
      ["upi", 200n],
    ]);
    expect(summary.cashReceived.amount).toBe(100n);
  });

  it("reconciles cash and non-cash refunds across mixed tenders and drawer events", () => {
    runProperty(cashFlowCaseArb, (raw) =>
      Effect.gen(function* () {
        const summary = yield* buildCashFlowSummary(raw);

        const expectedCashRefunded = totalOf(
          Array.map(
            Array.filter(
              raw.refunds,
              (refund) => refund.payoutKind === "legacy" || refund.payoutKind === "cash",
            ),
            (refund) => refund.amount,
          ),
        );

        const expectedNonCashRefunded = totalOf(
          Array.map(
            Array.filter(
              raw.refunds,
              (refund) => refund.payoutKind !== "legacy" && refund.payoutKind !== "cash",
            ),
            (refund) => refund.amount,
          ),
        );

        const plusOpening = yield* Money.add(summary.openingFloat, summary.cashReceived);
        const minusChange = yield* Money.subtract(plusOpening, summary.cashChange);
        const minusRefund = yield* Money.subtract(minusChange, summary.cashRefunded);
        const plusPayIns = yield* Money.add(minusRefund, summary.payIns);
        const minusPayOuts = yield* Money.subtract(plusPayIns, summary.payOuts);
        const expected = yield* Money.subtract(minusPayOuts, summary.cashDrops);

        const expectedVariance = yield* Money.subtract(
          summary.countedCash,
          summary.expectedCashDrawer,
        );

        const refundTotalCheck = yield* Money.add(summary.cashRefunded, summary.nonCashRefunded);

        const expectedKinds = [
          "cash",
          "card",
          "gift-card",
          "store-credit",
          "loyalty-points",
          ...Array.filter(["lanka-qr", "pix", "upi"], (method) =>
            Array.some(raw.tenders, (tender) => flowTenderKindOf(tender.kind) === method),
          ),
        ];

        const expectedTenderTotals = Array.map(
          expectedKinds,
          (kind) =>
            [
              kind,
              totalOf(
                Array.map(
                  Array.filter(raw.tenders, (tender) => flowTenderKindOf(tender.kind) === kind),
                  (tender) => tender.amount,
                ),
              ),
            ] as const,
        );

        const actualTenderTotals = Array.map(
          summary.tenderTotals,
          (tender) => [tender.kind, tender.amount.amount] as const,
        );

        return (
          Money.equal(summary.expectedCashDrawer, expected) &&
          Money.equal(summary.overShortVariance, expectedVariance) &&
          Money.equal(summary.refundTotal, refundTotalCheck) &&
          summary.cashRefunded.amount === expectedCashRefunded &&
          summary.nonCashRefunded.amount === expectedNonCashRefunded &&
          summary.cashReceived.amount ===
            totalOf(
              Array.map(
                Array.filter(raw.tenders, (tender) => tender.kind === 0),
                (tender) => tender.amount,
              ),
            ) &&
          Equal.equals(actualTenderTotals, expectedTenderTotals)
        );
      }),
    );
  });

  it("keeps aggregation invariant under receipt input ordering", () => {
    runProperty(shiftCaseArb, (raw) =>
      Effect.gen(function* () {
        const input = yield* buildShift(raw);

        const reversed = yield* buildShift({
          ...raw,
          receipts: Array.reverse(raw.receipts),
        });

        const summary = yield* ShiftReport.summarize(input);
        const reversedSummary = yield* ShiftReport.summarize(reversed);

        return Equal.equals(summary, reversedSummary);
      }),
    );
  });
});
