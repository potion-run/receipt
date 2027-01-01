import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as CashRounding from "../../src/CashRounding.ts";
import type { PricingError } from "../../src/Error.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Loyalty from "../../src/Loyalty.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import { CAD } from "../../src/money/currencies/CAD.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Tender from "../../src/Tender.ts";
import * as Count from "../../src/units/Count.ts";
import * as Quantity from "../../src/units/Quantity.ts";
import * as Rate from "../../src/units/Rate.ts";

const makeMoney = (amount: bigint, currency: Currency = USD): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, 2));

const makeLine = (
  id: string,
  unitPrice: bigint,
  quantity = 1,
  currency: Currency = USD,
): Model.LineItem =>
  Model.LineItem.make({
    id,
    name: id,
    quantity: Count.each(quantity),
    unitPrice: makeMoney(unitPrice, currency),
    modifiers: [],
  });

const simpleState = (
  lineAmount: bigint,
  currency: Currency = USD,
  discount = 0n,
  fee = 0n,
  tax = 0n,
  tip = 0n,
): Model.PricingState =>
  Model.PricingState.make({
    currency,
    lines: [makeLine("line-1", lineAmount, 1, currency)],
    adjustments:
      discount > 0n
        ? [
            Model.Adjustment.make({
              id: "discount-1",
              label: "Discount",
              amount: makeMoney(discount, currency),
            }),
          ]
        : [],
    taxLines:
      tax > 0n
        ? [
            Model.TaxLine.make({
              id: "tax-1",
              name: "Sales tax",
              rate: 0.09,
              base: makeMoney(lineAmount, currency),
              amount: makeMoney(tax, currency),
              included: false,
            }),
          ]
        : [],
    fees:
      fee > 0n
        ? [
            Model.FeeLine.make({
              id: "fee-1",
              name: "Fee",
              amount: makeMoney(fee, currency),
              isTaxable: false,
              isDiscountable: false,
            }),
          ]
        : [],
    tips: tip > 0n ? [Model.TipLine.make({ id: "tip-1", amount: makeMoney(tip, currency) })] : [],
    rounding: [],
  });

const snapshotFromState = (
  state: Model.PricingState,
): Effect.Effect<Model.ReceiptSnapshot, PricingError> =>
  Effect.gen(function* () {
    const totals = yield* Ledger.totals(state);

    return Model.ReceiptSnapshot.make({
      currency: state.currency,
      lines: state.lines,
      adjustments: state.adjustments,
      taxLines: state.taxLines,
      fees: state.fees,
      tips: state.tips,
      rounding: state.rounding,
      totals,
    });
  });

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
}

const buildReceipt = (raw: RawReceipt): Effect.Effect<Model.ReceiptSnapshot, PricingError> => {
  const lines = Array.map(raw.lines, (line, index) =>
    makeLine(`line-${index + 1}`, line.unitPrice, line.quantity),
  );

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

  const taxLines: ReadonlyArray<Model.TaxLine> =
    raw.tax > 0n
      ? [
          Model.TaxLine.make({
            id: "tax-1",
            name: "Sales tax",
            rate: 0.1,
            base: makeMoney(raw.tax),
            amount: makeMoney(raw.tax),
            included: false,
          }),
        ]
      : [];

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
      ? [Model.RoundingLine.make({ id: "rounding-1", amount: makeMoney(raw.rounding) })]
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

  return snapshotFromState(state);
};

type TenderKind = 0 | 1 | 2 | 3 | 4 | 5;

interface RawTender {
  readonly kind: TenderKind;
  readonly amount: bigint;
  readonly points: bigint;
}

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
        category: index % 2 === 0 ? "qr" : "card",
        provider: `provider-${index + 1}`,
        reference: `ref-${index + 1}`,
      });
  }
};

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

const existingRoundingArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -50n, maximum: 50n })),
);

const rawReceiptArb: Arbitrary.Arbitrary<RawReceipt> = Arbitrary.map(
  Arbitrary.all([linesArb, discountArb, feeArb, taxArb, tipArb, existingRoundingArb]),
  ([lines, discount, fee, tax, tip, rounding]) => ({
    lines,
    discount,
    fee,
    tax,
    tip,
    rounding,
  }),
);

const tenderKinds: ReadonlyArray<TenderKind> = [0, 1, 2, 3, 4, 5];

const kindArb: Arbitrary.Arbitrary<TenderKind> = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
  (index) => tenderKinds[index] ?? 0,
);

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

    return [
      CashRounding.rule("cash", makeMoney(increment)),
      CashRounding.rule("card", makeMoney(50n)),
    ];
  });

interface SettlementCase {
  readonly receipt: RawReceipt;
  readonly tenders: ReadonlyArray<RawTender>;
  readonly rounding: ReadonlyArray<CashRounding.TenderRounding>;
}

const settlementCaseArb: Arbitrary.Arbitrary<SettlementCase> = Arbitrary.map(
  Arbitrary.all([rawReceiptArb, rawTendersArb, roundingRulesArb]),
  ([receipt, tenders, rounding]) => ({ receipt, tenders, rounding }),
);

interface WalletCase {
  readonly receipt: RawReceipt;
  readonly amounts: ReadonlyArray<bigint>;
}

const walletAmountsArb = Arbitrary.array(tenderAmountArb, { minLength: 1, maxLength: 3 });

const walletCaseArb: Arbitrary.Arbitrary<WalletCase> = Arbitrary.map(
  Arbitrary.all([rawReceiptArb, walletAmountsArb]),
  ([receipt, amounts]) => ({ receipt, amounts }),
);

const spendArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 100000n })),
);

const moneyPerPointArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 500n })),
);

interface LoyaltyCase {
  readonly spend: bigint;
  readonly moneyPerPoint: bigint;
}

const loyaltyCaseArb: Arbitrary.Arbitrary<LoyaltyCase> = Arbitrary.map(
  Arbitrary.all([spendArb, moneyPerPointArb]),
  ([spend, moneyPerPoint]) => ({ spend, moneyPerPoint }),
);

const clawbackRefundArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 10000n })),
);

const clawbackExtraArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 10000n })),
);

interface ClawbackCase {
  readonly refund: bigint;
  readonly extra: bigint;
  readonly moneyPerPoint: bigint;
}

const clawbackCaseArb: Arbitrary.Arbitrary<ClawbackCase> = Arbitrary.map(
  Arbitrary.all([clawbackRefundArb, clawbackExtraArb, moneyPerPointArb]),
  ([refund, extra, moneyPerPoint]) => ({ refund, extra, moneyPerPoint }),
);

const roundTrip = <A, E>(schema: Schema.Codec<A, E, never, never>, value: A): A => {
  const encoded = Effect.runSync(Schema.encodeEffect(schema)(value));

  return Effect.runSync(Schema.decodeEffect(schema)(encoded));
};

describe("Tender settlement", () => {
  it.effect("settles mixed post-tax tenders without altering tax or gross", () =>
    Effect.gen(function* () {
      const receipt = yield* snapshotFromState(simpleState(1000n, USD, 100n, 50n, 90n, 25n));

      const tenders: ReadonlyArray<Tender.Tender> = [
        Tender.Card.make({ id: "card-1", amount: makeMoney(300n), reference: "auth-1" }),
        Tender.GiftCard.make({ id: "gift-1", amount: makeMoney(300n), code: "gc-1" }),
        Tender.StoreCredit.make({ id: "credit-1", amount: makeMoney(200n), accountId: "acct-1" }),
        Tender.LoyaltyPoints.make({
          id: "points-1",
          amount: makeMoney(265n),
          points: Count.each(265),
          memberId: "member-1",
        }),
      ];

      const settlement = yield* Tender.settle(receipt, tenders);

      expect(settlement.amountPaid.amount).toBe(1065n);
      expect(settlement.balanceDue.amount).toBe(0n);
      expect(settlement.changeDue.amount).toBe(0n);
      expect(settlement.cashRoundingDelta.amount).toBe(0n);
      expect(settlement.grandTotal.amount).toBe(1065n);
      expect(settlement.isSettled).toBe(true);
      expect(settlement.tenders.length).toBe(4);
      expect(Money.equal(settlement.totals.gross, receipt.totals.gross)).toBe(true);
      expect(Money.equal(settlement.totals.tax, receipt.totals.tax)).toBe(true);
      expect(settlement.totals.gross.amount).toBe(1000n);
      expect(settlement.totals.tax.amount).toBe(90n);
    }),
  );

  it.effect("rounds only cash tender amounts and computes exact changeDue", () =>
    Effect.gen(function* () {
      const receipt = yield* snapshotFromState(simpleState(1233n, CAD));

      const rules = [
        CashRounding.rule("cash", makeMoney(5n, CAD)),
        CashRounding.rule("card", makeMoney(50n, CAD)),
      ];

      const cashSettlement = yield* Tender.settle(
        receipt,
        [Tender.Cash.make({ id: "cash-1", amount: makeMoney(2000n, CAD) })],
        {
          rounding: rules,
        },
      );

      expect(cashSettlement.cashRoundingDelta.amount).toBe(2n);
      expect(cashSettlement.amountPaid.amount).toBe(2000n);
      expect(cashSettlement.changeDue.amount).toBe(765n);
      expect(cashSettlement.balanceDue.amount).toBe(0n);
      expect(cashSettlement.rounding.length).toBe(1);
      expect(cashSettlement.rounding[0]?.original.amount).toBe(1233n);
      expect(cashSettlement.rounding[0]?.rounded.amount).toBe(1235n);

      const cardSettlement = yield* Tender.settle(
        receipt,
        [Tender.Card.make({ id: "card-1", amount: makeMoney(1233n, CAD) })],
        {
          rounding: rules,
        },
      );

      expect(cardSettlement.cashRoundingDelta.amount).toBe(0n);
      expect(cardSettlement.rounding.length).toBe(0);
      expect(cardSettlement.changeDue.amount).toBe(0n);
      expect(cardSettlement.balanceDue.amount).toBe(0n);
    }),
  );

  it.effect("scopes cash rounding to the cash portion in mixed tenders", () =>
    Effect.gen(function* () {
      const receipt = yield* snapshotFromState(simpleState(1233n, CAD));

      const rules = [CashRounding.rule("cash", makeMoney(5n, CAD))];

      const settlement = yield* Tender.settle(
        receipt,
        [
          Tender.Card.make({ id: "card-1", amount: makeMoney(1000n, CAD) }),
          Tender.Cash.make({ id: "cash-1", amount: makeMoney(500n, CAD) }),
        ],
        { rounding: rules },
      );

      expect(settlement.cashRoundingDelta.amount).toBe(2n);
      expect(settlement.amountPaid.amount).toBe(1500n);
      expect(settlement.changeDue.amount).toBe(265n);
      expect(settlement.balanceDue.amount).toBe(0n);
      expect(settlement.rounding[0]?.original.amount).toBe(233n);
      expect(settlement.rounding[0]?.rounded.amount).toBe(235n);
    }),
  );

  it.effect("reports balanceDue for partial payments and accepts a pricing state directly", () =>
    Effect.gen(function* () {
      const receipt = yield* snapshotFromState(simpleState(1233n, CAD));
      const rules = [CashRounding.rule("cash", makeMoney(5n, CAD))];

      const partial = yield* Tender.settle(
        receipt,
        [Tender.Card.make({ id: "card-1", amount: makeMoney(500n, CAD) })],
        {
          rounding: rules,
        },
      );

      expect(partial.amountPaid.amount).toBe(500n);
      expect(partial.balanceDue.amount).toBe(733n);
      expect(partial.changeDue.amount).toBe(0n);
      expect(partial.cashRoundingDelta.amount).toBe(0n);
      expect(partial.isSettled).toBe(false);

      const fromState = yield* Tender.settle(simpleState(500n), [
        Tender.Cash.make({ id: "cash-1", amount: makeMoney(500n) }),
      ]);

      expect(fromState.isSettled).toBe(true);
      expect(fromState.amountPaid.amount).toBe(500n);
    }),
  );

  it.effect("scopes cash rounding to the cash portion when combined with external tenders", () =>
    Effect.gen(function* () {
      const receipt = yield* snapshotFromState(simpleState(1233n, CAD));
      const rules = [CashRounding.rule("cash", makeMoney(5n, CAD))];

      const external = Tender.External.make({
        id: "external-1",
        amount: makeMoney(1000n, CAD),
        method: "pix",
        category: "qr",
      });

      const overpaid = yield* Tender.settle(
        receipt,
        [external, Tender.Cash.make({ id: "cash-1", amount: makeMoney(500n, CAD) })],
        { rounding: rules },
      );

      expect(overpaid.cashRoundingDelta.amount).toBe(2n);
      expect(overpaid.amountPaid.amount).toBe(1500n);
      expect(overpaid.changeDue.amount).toBe(265n);
      expect(overpaid.balanceDue.amount).toBe(0n);
      expect(overpaid.rounding[0]?.original.amount).toBe(233n);
      expect(overpaid.rounding[0]?.rounded.amount).toBe(235n);

      const partial = yield* Tender.settle(
        receipt,
        [external, Tender.Cash.make({ id: "cash-1", amount: makeMoney(100n, CAD) })],
        { rounding: rules },
      );

      expect(partial.cashRoundingDelta.amount).toBe(0n);
      expect(partial.amountPaid.amount).toBe(1100n);
      expect(partial.changeDue.amount).toBe(0n);
      expect(partial.balanceDue.amount).toBe(133n);
    }),
  );

  it.effect("rejects blank external tender methods", () =>
    Effect.gen(function* () {
      const receipt = yield* snapshotFromState(simpleState(1000n));

      for (const method of ["", "   "]) {
        const failure = yield* Tender.settle(receipt, [
          Tender.External.make({ id: "external-1", amount: makeMoney(1000n), method }),
        ]).pipe(Effect.flip);

        expect(Predicate.isTagged(failure, "InvalidPricingStateError")).toBe(true);
      }
    }),
  );

  it("classifies tenders through shared exhaustive helpers", () => {
    const external = Tender.External.make({
      id: "external-1",
      amount: makeMoney(100n),
      method: "pix",
      label: "PIX",
    });

    expect(Tender.isCash(Tender.Cash.make({ id: "cash-1", amount: makeMoney(100n) }))).toBe(true);
    expect(Tender.isCash(external)).toBe(false);
    expect(Tender.kind(Tender.Cash.make({ id: "cash-1", amount: makeMoney(100n) }))).toBe("cash");
    expect(Tender.kind(Tender.Card.make({ id: "card-1", amount: makeMoney(100n) }))).toBe("card");
    expect(Tender.kind(Tender.GiftCard.make({ id: "gift-1", amount: makeMoney(100n) }))).toBe(
      "gift-card",
    );
    expect(Tender.kind(Tender.StoreCredit.make({ id: "credit-1", amount: makeMoney(100n) }))).toBe(
      "store-credit",
    );
    expect(
      Tender.kind(Tender.LoyaltyPoints.make({ id: "points-1", amount: makeMoney(100n) })),
    ).toBe("loyalty-points");
    expect(Tender.kind(external)).toBe("pix");

    expect(Tender.label(Tender.Cash.make({ id: "cash-1", amount: makeMoney(100n) }))).toBe("Cash");
    expect(
      Tender.label(
        Tender.Card.make({ id: "card-1", amount: makeMoney(100n), reference: "auth-1" }),
      ),
    ).toBe("Card auth-1");
    expect(
      Tender.label(Tender.GiftCard.make({ id: "gift-1", amount: makeMoney(100n), code: "gc-1" })),
    ).toBe("Gift card gc-1");
    expect(
      Tender.label(
        Tender.StoreCredit.make({ id: "credit-1", amount: makeMoney(100n), accountId: "acct-1" }),
      ),
    ).toBe("Store credit acct-1");
    expect(
      Tender.label(
        Tender.LoyaltyPoints.make({
          id: "points-1",
          amount: makeMoney(100n),
          memberId: "member-1",
        }),
      ),
    ).toBe("Loyalty points member-1");
    expect(Tender.label(external)).toBe("PIX");
    expect(
      Tender.label(
        Tender.External.make({
          id: "external-1",
          amount: makeMoney(100n),
          method: "pix",
          label: "PIX",
          reference: "ref-1",
        }),
      ),
    ).toBe("PIX ref-1");
    expect(
      Tender.label(
        Tender.External.make({ id: "external-2", amount: makeMoney(100n), method: "upi" }),
      ),
    ).toBe("upi");
  });

  it.effect("rejects negative tender amounts and currency mismatches", () =>
    Effect.gen(function* () {
      const receipt = yield* snapshotFromState(simpleState(1000n));

      const negative = yield* Tender.settle(receipt, [
        Tender.Cash.make({ id: "cash-1", amount: makeMoney(-1n) }),
      ]).pipe(Effect.flip);

      expect(Predicate.isTagged(negative, "InvalidPricingStateError")).toBe(true);

      const mismatch = yield* Tender.settle(receipt, [
        Tender.Card.make({ id: "card-1", amount: makeMoney(1000n, CAD) }),
      ]).pipe(Effect.flip);

      expect(Predicate.isTagged(mismatch, "CurrencyMismatchError")).toBe(true);
    }),
  );

  it.effect("round-trips tender variants and settlements through Schema", () =>
    Effect.gen(function* () {
      const tenders: ReadonlyArray<Tender.Tender> = [
        Tender.Cash.make({ id: "cash-1", amount: makeMoney(100n) }),
        Tender.Card.make({ id: "card-1", amount: makeMoney(200n), reference: "auth-1" }),
        Tender.GiftCard.make({ id: "gift-1", amount: makeMoney(300n), code: "gc-1" }),
        Tender.StoreCredit.make({ id: "credit-1", amount: makeMoney(400n), accountId: "acct-1" }),
        Tender.LoyaltyPoints.make({
          id: "points-1",
          amount: makeMoney(500n),
          points: Count.each(50),
          memberId: "member-1",
        }),
        Tender.External.make({ id: "external-1", amount: makeMoney(600n), method: "pix" }),
        Tender.External.make({
          id: "external-2",
          amount: makeMoney(700n),
          method: "lanka-qr",
          category: "qr",
          provider: "lanka-pay",
          label: "Lanka QR",
          reference: "qr-ref-1",
          metadata: { terminal: "pos-1" },
        }),
      ];

      const roundTrippedTenders = Array.map(tenders, (tender) => roundTrip(Tender.Tender, tender));

      expect(
        Array.every(roundTrippedTenders, (tender, index) => Equal.equals(tender, tenders[index])),
      ).toBe(true);

      const receipt = yield* snapshotFromState(simpleState(1233n, CAD));

      const settlement = yield* Tender.settle(
        receipt,
        [Tender.Cash.make({ id: "cash-1", amount: makeMoney(2000n, CAD) })],
        {
          rounding: [CashRounding.rule("cash", makeMoney(5n, CAD))],
        },
      );

      expect(Equal.equals(roundTrip(Tender.Settlement, settlement), settlement)).toBe(true);
    }),
  );
});

describe("Loyalty points", () => {
  it.effect("earns and redeems points through a Money per Point rate", () =>
    Effect.gen(function* () {
      const rate = Loyalty.LoyaltyRate.make(makeMoney(25n));

      expect(Rate.isRate(rate)).toBe(true);

      const earned = yield* Loyalty.earn(makeMoney(1000n), rate);
      const basePoints = Quantity.toBase(earned);

      expect(basePoints.numerator).toBe(40n);
      expect(basePoints.denominator).toBe(1n);

      const redeemed = yield* Loyalty.redeem(earned, rate);

      expect(Money.equal(redeemed, makeMoney(1000n))).toBe(true);

      const curried = yield* makeMoney(1000n).pipe(Loyalty.earn(rate));

      expect(Equal.equals(curried, earned)).toBe(true);
    }),
  );

  it.effect("earns exact fractional points and rounds redemption values", () =>
    Effect.gen(function* () {
      const rate = Loyalty.LoyaltyRate.make(makeMoney(3n));
      const earned = yield* Loyalty.earn(makeMoney(103n), rate);
      const basePoints = Quantity.toBase(earned);

      expect(basePoints.numerator).toBe(103n);
      expect(basePoints.denominator).toBe(3n);

      const halfPoint = Loyalty.points("1/2");
      const defaultRedeem = yield* Loyalty.redeem(halfPoint, rate);
      const floorRedeem = yield* Loyalty.redeem(halfPoint, rate, "floor");

      expect(defaultRedeem.amount).toBe(2n);
      expect(floorRedeem.amount).toBe(1n);
    }),
  );

  it.effect("claws back points on refunds and clamps balances at zero", () =>
    Effect.gen(function* () {
      const rate = Loyalty.LoyaltyRate.make(makeMoney(100n));
      const purchase = makeMoney(2000n);
      const refund = makeMoney(800n);

      const earned = yield* Loyalty.earn(purchase, rate);
      const clawed = yield* Loyalty.clawback(refund, rate);
      const alias = yield* Loyalty.refundClawback(refund, rate);
      const remaining = yield* Loyalty.applyClawback(earned, refund, rate);
      const full = yield* Loyalty.applyClawback(earned, purchase, rate);
      const over = yield* Loyalty.applyClawback(earned, makeMoney(5000n), rate);

      expect(Quantity.toBase(earned).numerator).toBe(20n);
      expect(Quantity.toBase(clawed).numerator).toBe(8n);
      expect(Quantity.toBase(remaining).numerator).toBe(12n);
      expect(Equal.equals(alias, clawed)).toBe(true);
      expect(Quantity.isZero(full)).toBe(true);
      expect(Quantity.isZero(over)).toBe(true);
    }),
  );

  it.effect("rejects negative amounts, non-positive rates, and currency mismatches", () =>
    Effect.gen(function* () {
      const rate = Loyalty.LoyaltyRate.make(makeMoney(25n));
      const zeroRate = Loyalty.LoyaltyRate.make(makeMoney(0n));

      const negativeSpend = yield* Loyalty.earn(makeMoney(-1n), rate).pipe(Effect.flip);

      expect(Predicate.isTagged(negativeSpend, "InvalidPricingStateError")).toBe(true);

      const negativePoints = yield* Loyalty.redeem(Count.each("-1"), rate).pipe(Effect.flip);

      expect(Predicate.isTagged(negativePoints, "InvalidPricingStateError")).toBe(true);

      const mismatch = yield* Loyalty.earn(makeMoney(100n, CAD), rate).pipe(Effect.flip);

      expect(Predicate.isTagged(mismatch, "CurrencyMismatchError")).toBe(true);

      const zero = yield* Loyalty.earn(makeMoney(100n), zeroRate).pipe(Effect.flip);

      expect(Predicate.isTagged(zero, "InvalidPricingStateError")).toBe(true);
    }),
  );
});

describe("Tender and loyalty property invariants", () => {
  it.effect.prop(
    "conserves settlement balance against grandTotal and cashRoundingDelta",
    { raw: settlementCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const receipt = yield* buildReceipt(raw.receipt);
        const tenders = Array.map(raw.tenders, (tender, index) => makeTender(tender, index));
        const settlement = yield* Tender.settle(receipt, tenders, { rounding: raw.rounding });
        const paidNet = yield* Money.subtract(settlement.amountPaid, settlement.changeDue);
        const left = yield* Money.add(paidNet, settlement.balanceDue);
        const due = yield* Money.add(settlement.totals.grandTotal, settlement.cashRoundingDelta);
        const hasCash = Array.some(tenders, (tender) => Predicate.isTagged(tender, "Cash"));
        const roundingScoped = hasCash || Money.isZero(settlement.cashRoundingDelta);

        const exclusive =
          !Money.isPositive(settlement.changeDue) || !Money.isPositive(settlement.balanceDue);

        return (
          Money.equal(left, due) &&
          roundingScoped &&
          exclusive &&
          Money.equal(settlement.totals.gross, receipt.totals.gross) &&
          Money.equal(settlement.totals.tax, receipt.totals.tax)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-tender-loyalty" } },
  );

  it.effect.prop(
    "never alters totals tax or gross for gift cards and store credit",
    { raw: walletCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const receipt = yield* buildReceipt(raw.receipt);

        const tenders: ReadonlyArray<Tender.Tender> = Array.map(raw.amounts, (amount, index) =>
          index % 2 === 0
            ? Tender.GiftCard.make({
                id: `gift-${index + 1}`,
                amount: makeMoney(amount),
              })
            : Tender.StoreCredit.make({
                id: `credit-${index + 1}`,
                amount: makeMoney(amount),
              }),
        );

        const settlement = yield* Tender.settle(receipt, tenders);

        return (
          Money.equal(settlement.totals.tax, receipt.totals.tax) &&
          Money.equal(settlement.totals.gross, receipt.totals.gross) &&
          Equal.equals(settlement.totals, receipt.totals)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-tender-loyalty" } },
  );

  it.effect.prop(
    "round-trips earned points into the original spend through redeem",
    { raw: loyaltyCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const rate = Loyalty.LoyaltyRate.make(makeMoney(raw.moneyPerPoint));
        const spend = makeMoney(raw.spend);
        const earned = yield* Loyalty.earn(spend, rate);
        const redeemed = yield* Loyalty.redeem(earned, rate);

        return Quantity.isPositive(earned) && Money.equal(redeemed, spend) && Rate.isRate(rate);
      }),
    { arbitrary: { runs: 40, seed: "recipt-tender-loyalty" } },
  );

  it.effect.prop(
    "claws back earned points on refunds without going negative",
    { raw: clawbackCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const rate = Loyalty.LoyaltyRate.make(makeMoney(raw.moneyPerPoint));
        const purchase = makeMoney(raw.refund + raw.extra);
        const refund = makeMoney(raw.refund);
        const oversized = yield* Money.add(purchase, makeMoney(1000n));
        const earned = yield* Loyalty.earn(purchase, rate);
        const clawed = yield* Loyalty.clawback(refund, rate);
        const remaining = Quantity.subtract(earned, clawed);
        const clamped = yield* Loyalty.applyClawback(earned, refund, rate);
        const full = yield* Loyalty.applyClawback(earned, purchase, rate);
        const floor = yield* Loyalty.applyClawback(earned, oversized, rate);

        return (
          Quantity.isPositive(earned) &&
          !Quantity.isNegative(remaining) &&
          Equal.equals(clamped, remaining) &&
          Quantity.isZero(full) &&
          Quantity.isZero(floor)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-tender-loyalty" } },
  );
});
