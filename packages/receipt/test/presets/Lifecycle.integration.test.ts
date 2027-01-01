import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - DateTime.makeUnsafe and effect/Rational are pinned test APIs
import * as Accounting from "../../src/Accounting.ts";
import * as Bundle from "../../src/Bundle.ts";
import * as CashRounding from "../../src/CashRounding.ts";
import * as Discount from "../../src/Discount.ts";
import * as Exchange from "../../src/Exchange.ts";
import * as Fx from "../../src/Fx.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Marketplace from "../../src/Marketplace.ts";
import * as Model from "../../src/Model.ts";
import { CAD } from "../../src/money/currencies/CAD.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Ecommerce from "../../src/presets/Ecommerce.ts";
import * as RestaurantPos from "../../src/presets/RestaurantPos.ts";
import * as PriceList from "../../src/PriceList.ts";
import * as PromoSolver from "../../src/PromoSolver.ts";
import * as ReceiptText from "../../src/ReceiptText.ts";
import * as Refund from "../../src/Refund.ts";
import * as ShiftReport from "../../src/ShiftReport.ts";
import * as Shipment from "../../src/Shipment.ts";
import * as Spec from "../../src/Spec.ts";
import * as Split from "../../src/Split.ts";
import * as Tax from "../../src/Tax.ts";
import * as Tender from "../../src/Tender.ts";
import * as TipPool from "../../src/TipPool.ts";
import * as Trace from "../../src/Trace.ts";
import * as Count from "../../src/units/Count.ts";
import * as Duration from "../../src/units/Duration.ts";
import * as Mass from "../../src/units/Mass.ts";

const makeMoney = (currency: Currency<string>, amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, 2));

const sumMoney = (
  currency: Currency<string>,
  amounts: ReadonlyArray<Money.Money<string>>,
): Money.Money<string> =>
  Effect.runSync(
    Effect.gen(function* () {
      const zero = yield* Money.zero(currency);

      return yield* Effect.reduce(
        amounts,
        () => zero,
        (total, amount) => Money.add(total, amount),
      );
    }),
  );

const makeLine = (
  id: string,
  name: string,
  quantity: Model.LineItem["quantity"],
  unitPrice: Money.Money<string>,
  taxCategory: string,
  sku?: string,
): Model.LineItem =>
  sku === undefined
    ? Model.LineItem.make({ id, name, quantity, unitPrice, modifiers: [], taxCategory })
    : Model.LineItem.make({ id, sku, name, quantity, unitPrice, modifiers: [], taxCategory });

const skippedEntry = (
  trace: ReadonlyArray<Trace.TraceEntry>,
  ruleId: string,
): Option.Option<Trace.Skipped> =>
  Option.flatMap(
    Array.findFirst(trace, (entry) => entry.ruleId === ruleId),
    (entry) => (Schema.is(Trace.Skipped)(entry) ? Option.some(entry) : Option.none()),
  );

describe("M14-1 lifecycle integration", () => {
  it.effect("runs a restaurant POS full shift through Z-report and balanced accounting", () =>
    Effect.gen(function* () {
      const instant = (iso: string): DateTime.Utc => DateTime.makeUnsafe(iso);

      const cheddar = Model.Modifier.make({
        id: "cheddar",
        name: "Aged cheddar",
        unitPrice: makeMoney(CAD, 200n),
        quantity: Count.each(1),
      });

      const combo = Bundle.BundleItem.make({
        id: "combo",
        name: "Burger + Fries combo",
        price: makeMoney(CAD, 2200n),
        components: [
          Bundle.BundleComponent.make({
            line: Model.LineItem.make({
              id: "burger",
              sku: "BURGER",
              name: "House burger",
              quantity: Count.each(1),
              unitPrice: makeMoney(CAD, 1600n),
              modifiers: [cheddar],
              taxCategory: "standard",
            }),
          }),
          Bundle.BundleComponent.make({
            line: Model.LineItem.make({
              id: "fries",
              sku: "FRIES",
              name: "Truffle fries",
              quantity: Count.each(1),
              unitPrice: makeMoney(CAD, 600n),
              modifiers: [],
              taxCategory: "standard",
            }),
          }),
        ],
      });

      const expanded = yield* Bundle.expandBundle(combo);

      expect(Array.map(expanded, (line) => line.id)).toEqual(["combo:burger", "combo:fries"]);
      expect(Array.map(expanded, (line) => line.unitPrice.amount)).toEqual([1450n, 550n]);
      expect(expanded[0]?.modifiers[0]?.name).toBe("Aged cheddar");

      const priceList = PriceList.PriceList.make({
        entries: [
          PriceList.PriceEntry.make({
            id: "wine-regular",
            sku: "WINE",
            unitPrice: makeMoney(CAD, 1500n),
            channel: "dine-in",
          }),
          PriceList.PriceEntry.make({
            id: "wine-happy-hour",
            sku: "WINE",
            unitPrice: makeMoney(CAD, 1200n),
            channel: "dine-in",
            window: PriceList.PriceWindow.make({
              start: instant("2025-01-01T15:00:00.000Z"),
              end: instant("2025-01-01T17:00:00.000Z"),
            }),
          }),
        ],
      });

      const state = Model.PricingState.make({
        currency: CAD,
        lines: [
          ...expanded,
          makeLine(
            "wine",
            "House red wine",
            Count.each(1),
            makeMoney(CAD, 1500n),
            "standard",
            "WINE",
          ),
          makeLine(
            "shared-dessert",
            "Shared dessert",
            Count.each(1),
            makeMoney(CAD, 900n),
            "standard",
          ),
        ],
        adjustments: [],
        taxLines: [],
        fees: [],
        tips: [],
        rounding: [],
      });

      const taxTable = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("hst", "HST", 0.13)])],
        "standard",
      );

      const receipt = yield* RestaurantPos.checkout(state, {
        taxTable,
        priceList,
        priceContext: PriceList.PriceContext.make({
          channel: "dine-in",
          window: PriceList.PriceWindow.make({
            start: instant("2025-01-01T16:00:00.000Z"),
            end: instant("2025-01-01T16:45:00.000Z"),
          }),
        }),
        fees: [
          Spec.FeePercentSpec.make({
            id: "auto-grat",
            name: "Auto gratuity",
            percent: 18,
            isTaxable: true,
            isDiscountable: false,
          }),
        ],
        tipPercent: 15,
        tipBase: "post-tax",
      });

      expect(receipt.lines[0]?.unitPrice.amount).toBe(1450n);
      expect(receipt.lines[0]?.modifiers[0]?.unitPrice.amount).toBe(200n);
      expect(receipt.lines[2]?.unitPrice.amount).toBe(1200n);
      expect(receipt.totals.gross.amount).toBe(4300n);
      expect(receipt.totals.discounts.amount).toBe(0n);
      expect(receipt.fees.length).toBe(1);
      expect(receipt.fees[0]?.id).toBe("auto-grat");
      expect(receipt.fees[0]?.amount.amount).toBe(774n);
      expect(receipt.fees[0]?.isTaxable).toBe(true);
      expect(receipt.totals.tax.amount).toBe(660n);
      expect(receipt.totals.tip.amount).toBe(860n);
      expect(receipt.totals.grandTotal.amount).toBe(6594n);
      const balanceCheck = yield* Ledger.assertBalanced(receipt);

      expect(balanceCheck).toBeUndefined();

      const groups: ReadonlyArray<Split.SplitGroup> = [
        Split.groupWithShares("seat-1", [
          Split.share("combo:burger", 1),
          Split.share("combo:fries", 1),
          Split.share("wine", 1),
          Split.share("shared-dessert", "1/2"),
        ]),
        Split.groupWithShares("seat-2", [Split.share("shared-dessert", "1/2")]),
      ];

      const splits = yield* Split.bySeat(receipt, groups);
      const splitTotal = yield* Split.sum(splits);

      expect(Array.map(splits, (split) => split.amount.amount)).toEqual([5904n, 690n]);
      expect(Money.equal(splitTotal, receipt.totals.grandTotal)).toBe(true);

      const roundingRules: ReadonlyArray<CashRounding.TenderRounding> = [
        CashRounding.rule("cash", makeMoney(CAD, 5n)),
      ];

      const giftAmount = makeMoney(CAD, 1500n);
      const cashDue = yield* Money.subtract(receipt.totals.grandTotal, giftAmount);
      const roundedCash = yield* CashRounding.roundForTender(cashDue, roundingRules, "cash");

      expect(roundedCash.original.amount).toBe(5094n);
      expect(roundedCash.rounded.amount).toBe(5095n);
      expect(roundedCash.adjustment.amount).toBe(1n);

      const settlement = yield* RestaurantPos.settle(
        receipt,
        [
          Tender.GiftCard.make({ id: "gift-100", amount: giftAmount, code: "GIFT-100" }),
          Tender.Cash.make({ id: "cash-drawer", amount: roundedCash.rounded }),
        ],
        { rounding: roundingRules },
      );

      expect(settlement.currency.code).toBe("CAD");
      expect(settlement.amountPaid.amount).toBe(6595n);
      expect(settlement.balanceDue.amount).toBe(0n);
      expect(settlement.changeDue.amount).toBe(0n);
      expect(settlement.cashRoundingDelta.amount).toBe(1n);
      expect(settlement.isSettled).toBe(true);

      const refund = yield* Refund.partial(receipt, makeMoney(CAD, 2000n));

      expect(refund.amount.amount).toBe(2000n);
      expect(
        sumMoney(
          CAD,
          Array.map(refund.lines, (line) => line.amount),
        ).amount,
      ).toBe(2000n);
      expect(
        sumMoney(
          CAD,
          Array.map(refund.lines, (line) => line.gross),
        ).amount,
      ).toBe(1304n);
      expect(
        sumMoney(
          CAD,
          Array.map(refund.lines, (line) => line.fees),
        ).amount,
      ).toBe(235n);
      expect(
        sumMoney(
          CAD,
          Array.map(refund.lines, (line) => line.tax),
        ).amount,
      ).toBe(200n);
      expect(
        sumMoney(
          CAD,
          Array.map(refund.lines, (line) => line.tip),
        ).amount,
      ).toBe(261n);

      const payouts = yield* TipPool.distribute(receipt.totals.tip, [
        {
          staffId: "server-alice",
          role: "server",
          hoursWorked: Duration.hours(6),
          weight: 1,
        },
        {
          staffId: "busser-bob",
          role: "busser",
          hoursWorked: Duration.hours(4),
          weight: 1,
        },
        {
          staffId: "bar-carol",
          role: "bartender",
          hoursWorked: Duration.hours(4),
          weight: 1.5,
        },
      ]);

      expect(Array.map(payouts, (payout) => payout.amount.amount)).toEqual([323n, 215n, 322n]);
      expect(
        Money.equal(
          sumMoney(
            CAD,
            Array.map(payouts, (payout) => payout.amount),
          ),
          receipt.totals.tip,
        ),
      ).toBe(true);

      const journal = yield* Accounting.toJournalEntries(
        receipt,
        settlement,
        Accounting.defaultAccounts,
        { refund },
      );

      const totalDebits = sumMoney(
        CAD,
        Array.map(journal, (entry) => entry.debit),
      );

      const totalCredits = sumMoney(
        CAD,
        Array.map(journal, (entry) => entry.credit),
      );

      expect(Money.equal(totalDebits, totalCredits)).toBe(true);
      expect(totalDebits.amount).toBe(8595n);
      expect(
        Array.every(journal, (entry) => Money.isZero(entry.debit) !== Money.isZero(entry.credit)),
      ).toBe(true);

      const drawerEvents: ReadonlyArray<ShiftReport.DrawerEvent> = [
        ShiftReport.OpeningFloat.make({ id: "opening-float", amount: makeMoney(CAD, 5000n) }),
        ShiftReport.PayIn.make({ id: "pay-in", amount: makeMoney(CAD, 1000n) }),
        ShiftReport.PayOut.make({ id: "pay-out", amount: makeMoney(CAD, 500n) }),
        ShiftReport.CashDrop.make({ id: "cash-drop", amount: makeMoney(CAD, 2000n) }),
      ];

      const shift = yield* ShiftReport.summarize(
        ShiftReport.ShiftInput.make({
          currency: CAD,
          receipts: [receipt],
          settlements: [settlement],
          refunds: [refund],
          drawerEvents,
          countedCash: makeMoney(CAD, 6595n),
        }),
      );

      const afterSales = yield* Money.subtract(shift.cashReceived, shift.cashChange);
      const afterRefund = yield* Money.subtract(afterSales, shift.cashRefunded);
      const withFloat = yield* Money.add(shift.openingFloat, shift.payIns);
      const afterPayouts = yield* Money.subtract(withFloat, shift.payOuts);
      const afterDrops = yield* Money.subtract(afterPayouts, shift.cashDrops);
      const expectedDrawer = yield* Money.add(afterDrops, afterRefund);

      expect(shift.receiptCount).toBe(1);
      expect(shift.settlementCount).toBe(1);
      expect(shift.refundCount).toBe(1);
      expect(shift.receiptTotals.grandTotal.amount).toBe(6594n);
      expect(shift.settlementAmountPaid.amount).toBe(6595n);
      expect(shift.settlementBalanceDue.amount).toBe(0n);
      expect(shift.settlementCashRoundingDelta.amount).toBe(1n);
      expect(shift.taxTotals.length).toBe(1);
      expect(shift.taxTotals[0]?.rateId).toBe("hst");
      expect(shift.taxTotals[0]?.amount.amount).toBe(660n);
      expect(shift.cashReceived.amount).toBe(5095n);
      expect(shift.cashRefunded.amount).toBe(2000n);
      expect(shift.refundTotal.amount).toBe(2000n);
      expect(Money.equal(expectedDrawer, shift.expectedCashDrawer)).toBe(true);
      expect(shift.expectedCashDrawer.amount).toBe(6595n);
      expect(shift.countedCash.amount).toBe(6595n);
      expect(shift.overShortVariance.amount).toBe(0n);
    }),
  );

  it.effect(
    "runs a cross-border e-commerce lifecycle with FX, promos, exchange, marketplace, and 42-col receipt",
    () =>
      Effect.gen(function* () {
        const state = Model.PricingState.make({
          currency: EUR,
          lines: [
            makeLine(
              "line-1",
              "Organic Tee",
              Count.each(1),
              makeMoney(EUR, 4000n),
              "standard",
              "TEE",
            ),
            makeLine(
              "line-2",
              "Ceramic Mug",
              Count.each(1),
              makeMoney(EUR, 1500n),
              "standard",
              "MUG",
            ),
            makeLine(
              "line-3",
              "Design Patterns eBook",
              Count.each(1),
              makeMoney(EUR, 2500n),
              "standard",
              "EBOOK",
            ),
          ],
          adjustments: [],
          taxLines: [],
          fees: [],
          tips: [],
          rounding: [],
        });

        const rate = Shipment.WeightRate.make({
          id: "weight",
          name: "Weight",
          baseFee: makeMoney(EUR, 500n),
          perKilogram: makeMoney(EUR, 150n),
        });

        const shipments = [
          Shipment.Shipment.make({
            id: "ship-1",
            type: "ship",
            lineIds: ["line-1"],
            weight: Mass.kg(2),
            method: "Standard shipping",
            isTaxable: true,
          }),
          Shipment.Shipment.make({
            id: "pickup-1",
            type: "pickup",
            lineIds: ["line-2"],
            method: "Store pickup",
          }),
          Shipment.Shipment.make({
            id: "digital-1",
            type: "digital",
            lineIds: ["line-3"],
            method: "Email delivery",
          }),
        ];

        const shippingPlan = yield* Shipment.plan(
          state,
          shipments,
          Shipment.weightCalculator(rate),
        );

        expect(
          Array.map(shippingPlan.summaries, (summary) => summary.shipment.fulfillmentType),
        ).toEqual(["ship", "pickup", "digital"]);
        expect(Array.map(shippingPlan.summaries, (summary) => summary.fee.amount)).toEqual([
          800n,
          0n,
          0n,
        ]);
        expect(Array.map(shippingPlan.summaries, (summary) => summary.lineTaxBase.amount)).toEqual([
          4000n,
          1500n,
          2500n,
        ]);

        const vatTable = Tax.table(
          [Tax.category("standard", [Tax.exclusiveRate("vat", "VAT", 0.2)])],
          "standard",
        );

        const promotions: ReadonlyArray<PromoSolver.PromotionCandidate> = [
          {
            id: "product-tee",
            label: "Tee 20% off",
            promotionClass: "product",
            combinesWith: PromoSolver.CombinesWith.make({
              product: true,
              order: false,
              shipping: true,
            }),
            rule: Discount.linePercent(20, "line-1", "Tee 20% off", "product-tee"),
            priority: 5,
          },
          {
            id: "product-mug",
            label: "Mug 10% off",
            promotionClass: "product",
            combinesWith: PromoSolver.CombinesWith.make({
              product: true,
              order: false,
              shipping: true,
            }),
            rule: Discount.linePercent(10, "line-2", "Mug 10% off", "product-mug"),
            priority: 4,
          },
          {
            id: "shipping-3",
            label: "€3 shipping off",
            promotionClass: "shipping",
            combinesWith: PromoSolver.CombinesWith.make({
              product: true,
              order: false,
              shipping: false,
            }),
            rule: Shipment.shippingDiscountFixed(
              makeMoney(EUR, 300n),
              "€3 shipping off",
              "shipping-3",
            ),
            priority: 3,
          },
          {
            id: "order-exclusive",
            label: "€10 off order",
            promotionClass: "order",
            combinesWith: PromoSolver.CombinesWith.make({
              product: false,
              order: false,
              shipping: false,
            }),
            rule: Discount.fixed(makeMoney(EUR, 1000n), "€10 off order", "order-exclusive"),
            priority: 10,
            exclusiveGroup: "order-exclusive",
          },
        ];

        const fx = Fx.snapshot({
          presentmentCurrency: EUR,
          settlementCurrency: USD,
          rate: Rational.makeUnsafe(11n, 10n),
          refundPolicy: "original-rate",
        });

        const traced = yield* Ecommerce.checkoutWithTrace(state, {
          taxTable: vatTable,
          shipments,
          shippingCalculator: Shipment.weightCalculator(rate),
          promotions,
          freeShippingThreshold: makeMoney(EUR, 7500n),
          freeShippingMode: "post-discount",
          fx,
        });

        expect(traced.receipt.currency.code).toBe("EUR");
        expect(traced.receipt.fx?.presentmentCurrency.code).toBe("EUR");
        expect(traced.receipt.fx?.settlementCurrency.code).toBe("USD");
        expect(traced.receipt.fx?.rate.numerator).toBe(11n);
        expect(traced.receipt.fx?.rate.denominator).toBe(10n);
        expect(traced.receipt.fx?.refundPolicy).toBe("original-rate");
        expect(traced.receipt.totals.gross.amount).toBe(8000n);
        expect(traced.receipt.totals.discounts.amount).toBe(950n);
        expect(traced.receipt.fees.length).toBe(1);
        expect(traced.receipt.fees[0]?.id).toBe("shipping:ship-1");
        expect(traced.receipt.fees[0]?.amount.amount).toBe(500n);
        expect(traced.receipt.totals.tax.amount).toBe(1510n);
        expect(traced.receipt.totals.grandTotal.amount).toBe(9060n);
        expect(Array.map(traced.receipt.adjustments, (adjustment) => adjustment.id)).toEqual([
          "product-tee:line-1",
          "product-mug:line-2",
        ]);

        const appliedIds = Array.flatMap(traced.trace, (entry) =>
          Schema.is(Trace.Applied)(entry) ? [entry.ruleId] : [],
        );

        expect(appliedIds).toContain("product-tee");
        expect(appliedIds).toContain("product-mug");
        expect(appliedIds).toContain("shipping-3");
        expect(Option.getOrUndefined(skippedEntry(traced.trace, "order-exclusive"))?.reason).toBe(
          "Incompatible with applied promotion: product-tee",
        );
        expect(traced.hints).toEqual(["Add €4.50 more for free shipping"]);
        expect(
          Option.getOrUndefined(skippedEntry(traced.trace, "free-shipping"))?.missingAmount?.amount,
        ).toBe(450n);
        expect(Option.getOrUndefined(skippedEntry(traced.trace, "free-shipping"))?.hint).toBe(
          "Add €4.50 more for free shipping",
        );

        const settlementTotal = yield* Fx.toSettlement(fx, traced.receipt.totals.grandTotal);
        const roundTripTotal = yield* Fx.toPresentment(fx, settlementTotal);

        expect(settlementTotal.currency.code).toBe("USD");
        expect(settlementTotal.amount).toBe(9966n);
        expect(Money.equal(roundTripTotal, traced.receipt.totals.grandTotal)).toBe(true);

        const settlement = yield* Ecommerce.settle(traced.receipt, [
          Tender.Card.make({
            id: "card-eu-1",
            amount: settlementTotal,
            reference: "AUTH-EU-1",
          }),
        ]);

        expect(settlement.currency.code).toBe("USD");
        expect(settlement.totals.grandTotal.amount).toBe(9966n);
        expect(settlement.amountPaid.amount).toBe(9966n);
        expect(settlement.balanceDue.amount).toBe(0n);
        expect(settlement.changeDue.amount).toBe(0n);
        expect(settlement.isSettled).toBe(true);

        const journal = yield* Accounting.toJournalEntries(
          traced.receipt,
          settlement,
          Accounting.defaultAccounts,
        );

        const totalDebits = sumMoney(
          EUR,
          Array.map(journal, (entry) => entry.debit),
        );

        const totalCredits = sumMoney(
          EUR,
          Array.map(journal, (entry) => entry.credit),
        );

        expect(Money.equal(totalDebits, totalCredits)).toBe(true);
        expect(totalDebits.amount).toBe(10010n);
        expect(journal.length).toBe(5);
        expect(Array.some(journal, (entry) => entry.id === "settlement.fxRounding")).toBe(false);
        expect(
          Array.some(
            journal,
            (entry) =>
              entry.account === Accounting.defaultAccounts.cardReceivable &&
              entry.debit.amount === 9060n,
          ),
        ).toBe(true);

        const refundedLine = yield* Refund.lines(traced.receipt, ["line-1"]);

        const replacementState = Model.PricingState.make({
          currency: EUR,
          lines: [
            makeLine(
              "line-replacement",
              "Desk Lamp",
              Count.each(1),
              makeMoney(EUR, 3000n),
              "standard",
              "LAMP",
            ),
          ],
          adjustments: [],
          taxLines: [],
          fees: [],
          tips: [],
          rounding: [],
        });

        const replacement = yield* Ecommerce.checkout(replacementState, { taxTable: vatTable });

        expect(replacement.totals.grandTotal.amount).toBe(3600n);

        const exchange = yield* Exchange.evaluateExchange({
          returned: traced.receipt,
          returnedLineIds: ["line-1"],
          replacement,
          restockingFee: Exchange.percent(10, false),
          issueStoreCredit: true,
        });

        expect(Money.equal(exchange.returnedCredit, refundedLine.amount)).toBe(true);
        expect(exchange.returnedCredit.amount).toBe(4142n);
        expect(exchange.restockingFee.amount).toBe(414n);
        expect(exchange.replacementTotal.amount).toBe(3600n);
        expect(exchange.netBalanceDue.amount).toBe(0n);
        expect(exchange.netRefundDue.amount).toBe(128n);
        expect(exchange.storeCreditIssued.amount).toBe(128n);

        const breakdown = yield* Marketplace.splitReceipt(
          traced.receipt,
          {
            "line-1": "vendor-atelier",
            "line-2": "vendor-ceramics",
            "line-3": "vendor-press",
          },
          [
            {
              vendorId: "vendor-atelier",
              commissionPercent: 10,
              facilitatorWithholdsTax: true,
            },
            {
              vendorId: "vendor-ceramics",
              commissionPercent: 15,
              commissionFixed: makeMoney(EUR, 50n),
              facilitatorWithholdsTax: false,
            },
            {
              vendorId: "vendor-press",
              commissionPercent: 5,
              facilitatorWithholdsTax: false,
            },
          ],
          { percent: 2.9, fixed: makeMoney(EUR, 30n) },
        );

        expect(Array.map(breakdown.payouts, (payout) => payout.vendorId)).toEqual([
          "vendor-atelier",
          "vendor-ceramics",
          "vendor-press",
        ]);
        expect(Array.map(breakdown.payouts, (payout) => payout.netPayout.amount)).toEqual([
          3293n,
          1369n,
          2614n,
        ]);
        expect(breakdown.totalPlatformCommission.amount).toBe(800n);
        expect(breakdown.totalProcessorFee.amount).toBe(293n);
        expect(breakdown.facilitatorTaxWithheld.amount).toBe(691n);

        const distributed = sumMoney(EUR, [
          ...Array.map(breakdown.payouts, (payout) => payout.netPayout),
          breakdown.totalPlatformCommission,
          breakdown.totalProcessorFee,
          breakdown.facilitatorTaxWithheld,
        ]);

        expect(Money.equal(distributed, traced.receipt.totals.grandTotal)).toBe(true);

        const renderOptions: ReceiptText.RenderOptions = {
          width: 42,
          headerLines: ["Recipt Global", "Order #M14"],
          footerLines: ["Danke"],
        };

        const receiptText = ReceiptText.render(traced.receipt, renderOptions, settlement);

        expect(receiptText.length).toBeGreaterThan(0);
        expect(Array.every(receiptText, (line) => line.length <= 42)).toBe(true);
        expect(receiptText[0]).toBe("Recipt Global");
        expect(receiptText[1]).toBe("Order #M14");
        expect(receiptText[2]).toBe(Str.repeat("=", 42));
        expect(
          Array.some(
            receiptText,
            (line) => Str.includes(line, "Total") && Str.includes(line, "€90.60"),
          ),
        ).toBe(true);
        expect(
          Array.some(
            receiptText,
            (line) => Str.includes(line, "Card AUTH-EU-1") && Str.includes(line, "$99.66"),
          ),
        ).toBe(true);
        expect(receiptText.at(-1)).toBe("Danke");
        expect(
          ReceiptText.render(
            traced.receipt,
            { headerLines: ["Recipt Global", "Order #M14"], footerLines: ["Danke"] },
            settlement,
          ),
        ).toEqual(receiptText);
      }),
  );
});
