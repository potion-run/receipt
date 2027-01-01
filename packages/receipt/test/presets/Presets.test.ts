import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off strictEffectProvide:off - effect/Arbitrary is the pinned property-testing API
import * as Accounting from "../../src/Accounting.ts";
import * as CashRounding from "../../src/CashRounding.ts";
import * as Discount from "../../src/Discount.ts";
import * as Fx from "../../src/Fx.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { CAD } from "../../src/money/currencies/CAD.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { GBP } from "../../src/money/currencies/GBP.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Ecommerce from "../../src/presets/Ecommerce.ts";
import * as RestaurantPos from "../../src/presets/RestaurantPos.ts";
import * as RetailPos from "../../src/presets/RetailPos.ts";
import * as PriceList from "../../src/PriceList.ts";
import * as PromoSolver from "../../src/PromoSolver.ts";
import * as Refund from "../../src/Refund.ts";
import * as ShiftReport from "../../src/ShiftReport.ts";
import * as Shipment from "../../src/Shipment.ts";
import * as Spec from "../../src/Spec.ts";
import * as Split from "../../src/Split.ts";
import * as Tax from "../../src/Tax.ts";
import * as Tender from "../../src/Tender.ts";
import * as Trace from "../../src/Trace.ts";
import * as Count from "../../src/units/Count.ts";
import * as Duration from "../../src/units/Duration.ts";
import * as Mass from "../../src/units/Mass.ts";

const makeMoney = (currency: Currency<string>, amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, 2));

const makeLine = (
  id: string,
  name: string,
  quantity: Model.LineItem["quantity"],
  unitPrice: Money.Money<string>,
  taxCategory?: string,
): Model.LineItem =>
  taxCategory === undefined
    ? Model.LineItem.make({ id, name, quantity, unitPrice, modifiers: [] })
    : Model.LineItem.make({ id, name, quantity, unitPrice, modifiers: [], taxCategory });

const makeState = (
  currency: Currency<string>,
  lines: ReadonlyArray<Model.LineItem>,
): Model.PricingState =>
  Model.PricingState.make({
    currency,
    lines,
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const usTax = Tax.table(
  [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.0825)])],
  "standard",
);

describe("Ecommerce preset", () => {
  it.effect("applies serializable promotions, shipping, and sales tax to a cart", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Tee", Count.each(2), makeMoney(USD, 2499n), "standard"),
        Model.LineItem.make({
          id: "line-2",
          sku: "MUG",
          name: "Mug",
          quantity: Count.each(3),
          unitPrice: makeMoney(USD, 1200n),
          modifiers: [],
          taxCategory: "standard",
        }),
      ]);

      const options: Ecommerce.EcommerceOptions = {
        taxTable: usTax,
        discounts: [
          Spec.DiscountPercentSpec.make({
            id: "welcome",
            label: "Welcome 10%",
            percent: 10,
            allocate: true,
          }),
          Spec.DiscountBuyXGetYSpec.make({
            id: "mug-b2g1",
            label: "Mug B2G1",
            buyQuantity: 2,
            getQuantity: 1,
            sku: "MUG",
          }),
        ],
        fees: [
          Spec.FeeFixedSpec.make({
            id: "shipping",
            name: "Standard shipping",
            amount: "5.95",
            isTaxable: true,
            isDiscountable: false,
          }),
        ],
      };

      const receipt = yield* Ecommerce.checkout(state, options);

      expect(receipt.lines.length).toBe(2);
      expect(receipt.adjustments.length).toBe(3);
      expect(
        Array.every(receipt.adjustments, (adjustment) => adjustment.lineId !== undefined),
      ).toBe(true);
      expect(receipt.totals.gross.amount).toBe(8598n);
      expect(receipt.totals.discounts.amount).toBe(2060n);
      expect(receipt.fees.length).toBe(1);
      expect(receipt.fees[0]?.name).toBe("Standard shipping");
      expect(receipt.fees[0]?.amount.amount).toBe(595n);
      expect(receipt.taxLines.length).toBe(3);
      expect(receipt.totals.tax.amount).toBe(588n);
      expect(receipt.totals.grandTotal.amount).toBe(7721n);
      const balanceCheck = yield* Ledger.assertBalanced(receipt);

      expect(balanceCheck).toBeUndefined();
      expect(Ecommerce.rule).toBe(Ecommerce.pipeline);
    }),
  );

  it.effect("stacks product and shipping promos while an exclusive order promo competes", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Tee", Count.each(1), makeMoney(USD, 5000n), "standard"),
      ]);

      const rate = Shipment.WeightRate.make({
        id: "flat",
        name: "Flat",
        baseFee: makeMoney(USD, 1000n),
        perKilogram: makeMoney(USD, 0n),
      });

      const shipment = Shipment.Shipment.make({
        id: "ship-1",
        type: "ship",
        lineIds: ["line-1"],
        weight: Mass.kg(1),
        method: "Standard shipping",
        isTaxable: true,
      });

      const taxTable = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)])],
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
        },
        {
          id: "order-exclusive",
          label: "Exclusive $12 off",
          promotionClass: "order",
          combinesWith: PromoSolver.CombinesWith.make({
            product: false,
            order: false,
            shipping: false,
          }),
          rule: Discount.fixed(makeMoney(USD, 1200n), "Exclusive $12 off", "order-exclusive"),
          priority: 10,
          exclusiveGroup: "order-exclusive",
        },
        {
          id: "shipping-5",
          label: "Shipping $5 off",
          promotionClass: "shipping",
          combinesWith: PromoSolver.CombinesWith.make({
            product: true,
            order: false,
            shipping: false,
          }),
          rule: Shipment.shippingDiscountFixed(
            makeMoney(USD, 500n),
            "Shipping $5 off",
            "shipping-5",
          ),
        },
      ];

      const traced = yield* Ecommerce.checkoutWithTrace(state, {
        taxTable,
        shipments: [shipment],
        shippingCalculator: Shipment.weightCalculator(rate),
        promotions,
      });

      expect(traced.receipt.totals.gross.amount).toBe(5000n);
      expect(traced.receipt.totals.discounts.amount).toBe(1000n);
      expect(traced.receipt.totals.fees.amount).toBe(500n);
      expect(traced.receipt.totals.tax.amount).toBe(450n);
      expect(traced.receipt.totals.grandTotal.amount).toBe(4950n);

      const productEntry = Array.findFirst(traced.trace, (entry) => entry.ruleId === "product-tee");
      const shippingEntry = Array.findFirst(traced.trace, (entry) => entry.ruleId === "shipping-5");

      const orderEntry = Array.findFirst(
        traced.trace,
        (entry) => entry.ruleId === "order-exclusive",
      );

      expect(Option.isSome(productEntry) && Schema.is(Trace.Applied)(productEntry.value)).toBe(
        true,
      );
      expect(Option.isSome(shippingEntry) && Schema.is(Trace.Applied)(shippingEntry.value)).toBe(
        true,
      );
      expect(Option.isSome(orderEntry) && Schema.is(Trace.Skipped)(orderEntry.value)).toBe(true);

      const orderReason = Option.match(orderEntry, {
        onNone: () => undefined,
        onSome: (entry) => (Schema.is(Trace.Skipped)(entry) ? entry.reason : undefined),
      });

      expect(orderReason).toBe("Incompatible with applied promotion: product-tee");
    }),
  );

  it.effect("supports tax-inclusive VAT checkouts", () =>
    Effect.gen(function* () {
      const state = makeState(GBP, [
        makeLine("line-1", "Coat", Count.each(1), makeMoney(GBP, 12000n), "standard"),
      ]);

      const table = Tax.table(
        [Tax.category("standard", [Tax.inclusiveRate("vat", "VAT", 0.2)])],
        "standard",
      );

      const receipt = yield* Ecommerce.checkout(state, {
        taxTable: table,
        discounts: [
          Spec.DiscountPercentSpec.make({
            id: "sale",
            label: "Sale 10%",
            percent: 10,
            allocate: true,
          }),
        ],
      });

      expect(receipt.totals.discounts.amount).toBe(1200n);
      expect(receipt.totals.tax.amount).toBe(1800n);
      expect(receipt.totals.grandTotal.amount).toBe(10800n);
    }),
  );

  it.effect("wires price lists, shipments, trace, and tender settlement", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        Model.LineItem.make({
          id: "line-1",
          sku: "TEE",
          name: "Tee",
          quantity: Count.each(1),
          unitPrice: makeMoney(USD, 2499n),
          modifiers: [],
          taxCategory: "standard",
        }),
      ]);

      const priceList = PriceList.PriceList.make({
        entries: [
          PriceList.PriceEntry.make({
            id: "tee-vip",
            sku: "TEE",
            unitPrice: makeMoney(USD, 1999n),
            channel: "web",
            customerGroup: "vip",
          }),
        ],
      });

      const rate = Shipment.WeightRate.make({
        id: "flat",
        name: "Flat",
        baseFee: makeMoney(USD, 500n),
        perKilogram: makeMoney(USD, 200n),
      });

      const shipment = Shipment.Shipment.make({
        id: "ship-1",
        type: "ship",
        lineIds: ["line-1"],
        weight: Mass.kg(1),
        method: "Expedited",
      });

      const options: Ecommerce.EcommerceOptions = {
        taxTable: usTax,
        priceList,
        priceContext: PriceList.PriceContext.make({ channel: "web", customerGroup: "vip" }),
        shipments: [shipment],
        shippingCalculator: Shipment.weightCalculator(rate),
        freeShippingThreshold: makeMoney(USD, 5000n),
        freeShippingMode: "post-discount",
      };

      const traced = yield* Ecommerce.checkoutWithTrace(state, options);

      expect(traced.receipt.lines[0]?.unitPrice.amount).toBe(1999n);
      expect(traced.receipt.fees[0]?.amount.amount).toBe(700n);
      expect(Array.some(traced.trace, Schema.is(Trace.Skipped))).toBe(true);
      expect(traced.hints).toEqual(["Add $30.01 more for free shipping"]);

      const giftAmount = makeMoney(USD, 500n);
      const cardAmount = yield* Money.subtract(traced.receipt.totals.grandTotal, giftAmount);

      const tenders: ReadonlyArray<Tender.Tender> = [
        Tender.GiftCard.make({ id: "gift-1", amount: giftAmount, code: "gift-1" }),
        Tender.Card.make({ id: "card-1", amount: cardAmount, reference: "auth-1" }),
      ];

      const settlement = yield* Ecommerce.settle(traced.receipt, tenders);

      expect(settlement.amountPaid.amount).toBe(traced.receipt.totals.grandTotal.amount);
      expect(settlement.balanceDue.amount).toBe(0n);
      expect(settlement.changeDue.amount).toBe(0n);

      const combined = yield* Ecommerce.checkoutWithSettlement(state, {
        ...options,
        tenders: [Tender.Card.make({ id: "card-2", amount: makeMoney(USD, 100000n) })],
      });

      expect(combined.settlement.isSettled).toBe(true);
      expect(combined.trace.length).toBe(traced.trace.length);
    }),
  );
});

describe("Ecommerce FX end-to-end", () => {
  it.effect("carries locked FX through checkout, settlement, accounting, and refund policy", () =>
    Effect.gen(function* () {
      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)])],
        "standard",
      );

      const state = makeState(USD, [
        makeLine("line-1", "Coat", Count.each(1), makeMoney(USD, 10000n), "standard"),
      ]);

      const rate = Rational.makeUnsafe(9n, 10n);

      const fx = Fx.snapshot({
        presentmentCurrency: USD,
        settlementCurrency: EUR,
        rate,
        refundPolicy: "original-rate",
      });

      const spotFx = Fx.snapshot({
        presentmentCurrency: USD,
        settlementCurrency: EUR,
        rate,
        refundPolicy: "spot-rate",
      });

      const snapshot = yield* Ecommerce.checkout(state, { taxTable: table, fx });

      expect(snapshot.fx?.rate.numerator).toBe(9n);
      expect(snapshot.fx?.refundPolicy).toBe("original-rate");

      const traced = yield* Ecommerce.checkoutWithTrace(state, { taxTable: table, fx });

      expect(traced.receipt.fx?.settlementCurrency.code).toBe("EUR");
      expect(traced.receipt.totals.grandTotal.amount).toBe(11000n);

      const checkout = yield* Ecommerce.checkoutWithSettlement(state, {
        taxTable: table,
        fx,
        tenders: [Tender.Card.make({ id: "card-1", amount: makeMoney(EUR, 9900n) })],
      });

      expect(checkout.settlement.currency.code).toBe("EUR");
      expect(checkout.settlement.totals.grandTotal.amount).toBe(9900n);
      expect(checkout.settlement.amountPaid.amount).toBe(9900n);
      expect(checkout.settlement.isSettled).toBe(true);

      const entries = yield* Accounting.toJournalEntries(
        checkout.receipt,
        checkout.settlement,
        Accounting.defaultAccounts,
      );

      const debitTotal = Array.reduce(entries, 0n, (sum, entry) => sum + entry.debit.amount);
      const creditTotal = Array.reduce(entries, 0n, (sum, entry) => sum + entry.credit.amount);

      expect(debitTotal).toBe(creditTotal);
      expect(
        Array.some(
          entries,
          (entry) =>
            entry.account === Accounting.defaultAccounts.cardReceivable &&
            entry.debit.amount === 11000n,
        ),
      ).toBe(true);
      expect(
        Array.some(
          entries,
          (entry) =>
            entry.account === Accounting.defaultAccounts.revenue && entry.credit.amount === 10000n,
        ),
      ).toBe(true);
      expect(
        Array.some(
          entries,
          (entry) =>
            entry.account === Accounting.defaultAccounts.taxPayable &&
            entry.credit.amount === 1000n,
        ),
      ).toBe(true);

      const refund = yield* Refund.partial(checkout.receipt, makeMoney(USD, 5500n));
      const originalRefundSettlement = yield* Fx.refundToSettlement(fx, refund.amount);

      const spotRefundSettlement = yield* Fx.refundToSettlement(
        spotFx,
        refund.amount,
        Rational.makeUnsafe(1n, 1n),
      );

      expect(originalRefundSettlement.currency.code).toBe("EUR");
      expect(originalRefundSettlement.amount).toBe(4950n);
      expect(spotRefundSettlement.currency.code).toBe("EUR");
      expect(spotRefundSettlement.amount).toBe(5500n);
    }),
  );
});

describe("RetailPos preset", () => {
  it.effect("prices weighted goods and applies tender-specific cash rounding", () =>
    Effect.gen(function* () {
      const state = makeState(CAD, [
        makeLine("line-1", "Bananas", Mass.lb("1.5"), makeMoney(CAD, 400n), "standard"),
        makeLine("line-2", "Bread", Count.each(1), makeMoney(CAD, 450n), "standard"),
      ]);

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("gst", "GST", 0.05)])],
        "standard",
      );

      const options: RetailPos.RetailPosOptions = {
        taxTable: table,
        discounts: [
          Spec.DiscountPercentSpec.make({
            id: "member",
            label: "Member 10%",
            percent: 10,
            allocate: true,
          }),
        ],
        fees: [
          Spec.FeeFixedSpec.make({
            id: "bag",
            name: "Bag fee",
            amount: "0.25",
            isTaxable: false,
            isDiscountable: false,
          }),
        ],
        rounding: [CashRounding.rule("cash", makeMoney(CAD, 5n))],
        tender: "cash",
      };

      const cashReceipt = yield* RetailPos.checkout(state, options);
      const cardReceipt = yield* RetailPos.checkout(state, { ...options, tender: "card" });

      expect(cashReceipt.totals.gross.amount).toBe(1050n);
      expect(cashReceipt.totals.discounts.amount).toBe(105n);
      expect(cashReceipt.totals.fees.amount).toBe(25n);
      expect(cashReceipt.totals.tax.amount).toBe(47n);
      expect(cashReceipt.totals.rounding.amount).toBe(-2n);
      expect(cashReceipt.totals.grandTotal.amount).toBe(1015n);
      expect(cardReceipt.totals.rounding.amount).toBe(0n);
      expect(cardReceipt.totals.grandTotal.amount).toBe(1017n);
      expect(RetailPos.rule).toBe(RetailPos.pipeline);
    }),
  );

  it.effect("wires price lists, shipments, and traced checkout", () =>
    Effect.gen(function* () {
      const state = makeState(CAD, [
        Model.LineItem.make({
          id: "line-1",
          sku: "BREAD",
          name: "Bread",
          quantity: Count.each(1),
          unitPrice: makeMoney(CAD, 450n),
          modifiers: [],
          taxCategory: "standard",
        }),
      ]);

      const priceList = PriceList.PriceList.make({
        entries: [
          PriceList.PriceEntry.make({
            id: "bread-store",
            sku: "BREAD",
            unitPrice: makeMoney(CAD, 399n),
            channel: "store",
          }),
        ],
      });

      const rate = Shipment.WeightRate.make({
        id: "flat",
        name: "Flat",
        baseFee: makeMoney(CAD, 100n),
        perKilogram: makeMoney(CAD, 0n),
      });

      const shipment = Shipment.Shipment.make({
        id: "ship-1",
        type: "ship",
        lineIds: ["line-1"],
        weight: Mass.kg(1),
      });

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("gst", "GST", 0.05)])],
        "standard",
      );

      const traced = yield* RetailPos.checkoutWithTrace(state, {
        taxTable: table,
        priceList,
        priceContext: PriceList.PriceContext.make({ channel: "store" }),
        shipments: [shipment],
        shippingCalculator: Shipment.weightCalculator(rate),
      });

      expect(traced.receipt.lines[0]?.unitPrice.amount).toBe(399n);
      expect(traced.receipt.fees[0]?.amount.amount).toBe(100n);
      expect(traced.receipt.totals.tax.amount).toBe(25n);
      expect(traced.receipt.totals.grandTotal.amount).toBe(524n);
      expect(Array.some(traced.trace, (entry) => entry.ruleId === "price-list")).toBe(true);
      expect(Array.some(traced.trace, (entry) => entry.ruleId === "shipping")).toBe(true);
    }),
  );

  it.effect("applies taxOptions to static checkout and matches Tax.layerFromTable", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Mug", Count.each(1), makeMoney(USD, 10000n), "standard"),
      ]);

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)])],
        "standard",
      );

      const fees = [
        Spec.FeeFixedSpec.make({
          id: "fee-1",
          name: "Gift wrap",
          amount: "5.00",
          isTaxable: true,
          isDiscountable: false,
        }),
      ];

      const staticReceipt = yield* RetailPos.checkout(state, {
        taxTable: table,
        taxOptions: { shelfPriceLocked: true },
        fees,
      });

      const resolverReceipt = yield* RetailPos.checkoutWithResolver(state, {
        taxOptions: { shelfPriceLocked: true },
        fees,
      }).pipe(Effect.provide(Tax.layerFromTable(table)));

      const summary = (receipt: Model.ReceiptSnapshot): ReadonlyArray<string> =>
        Array.map(
          receipt.taxLines,
          (line) => `${line.id}:${line.base.amount}:${line.amount.amount}:${line.included}`,
        );

      expect(staticReceipt.taxLines.length).toBe(2);
      expect(Array.every(staticReceipt.taxLines, (line) => line.included)).toBe(true);
      expect(summary(resolverReceipt)).toEqual(summary(staticReceipt));
      expect(resolverReceipt.totals.tax.amount).toBe(staticReceipt.totals.tax.amount);
      expect(resolverReceipt.totals.grandTotal.amount).toBe(staticReceipt.totals.grandTotal.amount);
    }),
  );

  it.effect("uses a custom TaxResolver for lines and fees across resolver checkout variants", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        Model.LineItem.make({
          id: "line-1",
          sku: "BOOK",
          name: "Book",
          quantity: Count.each(1),
          unitPrice: makeMoney(USD, 20000n),
          modifiers: [],
          taxCategory: "books",
        }),
        Model.LineItem.make({
          id: "line-2",
          sku: "GADGET",
          name: "Gadget",
          quantity: Count.each(1),
          unitPrice: makeMoney(USD, 10000n),
          modifiers: [],
          taxCategory: "standard",
        }),
      ]);

      const fees = [
        Spec.FeeFixedSpec.make({
          id: "fee-1",
          name: "Gift wrap",
          amount: "5.00",
          isTaxable: true,
          isDiscountable: false,
        }),
      ];

      const layer = Tax.layerFromFn((category, context) => {
        if (
          context?.line?.sku === "BOOK" ||
          (Option.isSome(category) && category.value === "books")
        ) {
          return Effect.succeed([]);
        }

        if (context?.region !== undefined && context.region === context.jurisdiction) {
          return Effect.succeed([
            Tax.exclusiveRate("cgst", "CGST", 0.09),
            Tax.exclusiveRate("sgst", "SGST", 0.09),
          ]);
        }

        return Effect.succeed([Tax.exclusiveRate("igst", "IGST", 0.18)]);
      });

      const intrastateOptions: RetailPos.RetailPosResolverOptions = {
        taxOptions: { context: { jurisdiction: "IN-KA", region: "IN-KA" } },
        fees,
        tenders: [Tender.Card.make({ id: "card-1", amount: makeMoney(USD, 200000n) })],
      };

      const interstateOptions: RetailPos.RetailPosResolverOptions = {
        ...intrastateOptions,
        taxOptions: { context: { jurisdiction: "IN-KA", region: "IN-MH" } },
      };

      const summary = (receipt: Model.ReceiptSnapshot): ReadonlyArray<string> =>
        Array.map(
          receipt.taxLines,
          (line) => `${line.id}:${line.base.amount}:${line.amount.amount}:${line.included}`,
        );

      const expectedIntrastate: ReadonlyArray<string> = [
        "line-2:cgst:10000:900:false",
        "line-2:sgst:10000:900:false",
        "fee-1:cgst:500:45:false",
        "fee-1:sgst:500:45:false",
      ];

      const expectedInterstate: ReadonlyArray<string> = [
        "line-2:igst:10000:1800:false",
        "fee-1:igst:500:90:false",
      ];

      const checkoutReceipt = yield* Effect.provide(
        RetailPos.checkout(state, intrastateOptions),
        layer,
      );

      const aliasReceipt = yield* Effect.provide(
        RetailPos.checkoutWithResolver(state, intrastateOptions),
        layer,
      );

      const traced = yield* Effect.provide(
        RetailPos.checkoutWithTrace(state, intrastateOptions),
        layer,
      );

      const tracedAlias = yield* Effect.provide(
        RetailPos.checkoutWithTraceWithResolver(state, intrastateOptions),
        layer,
      );

      const settled = yield* Effect.provide(
        RetailPos.checkoutWithSettlement(state, intrastateOptions),
        layer,
      );

      const settledAlias = yield* Effect.provide(
        RetailPos.checkoutWithSettlementWithResolver(state, intrastateOptions),
        layer,
      );

      const interstate = yield* Effect.provide(
        RetailPos.checkoutWithResolver(state, interstateOptions),
        layer,
      );

      expect(summary(checkoutReceipt)).toEqual(expectedIntrastate);
      expect(checkoutReceipt.totals.tax.amount).toBe(1890n);
      expect(checkoutReceipt.totals.grandTotal.amount).toBe(32390n);
      expect(summary(aliasReceipt)).toEqual(expectedIntrastate);
      expect(summary(traced.receipt)).toEqual(expectedIntrastate);
      expect(summary(tracedAlias.receipt)).toEqual(expectedIntrastate);
      expect(summary(settled.receipt)).toEqual(expectedIntrastate);
      expect(settled.settlement.isSettled).toBe(true);
      expect(summary(settledAlias.receipt)).toEqual(expectedIntrastate);
      expect(summary(interstate)).toEqual(expectedInterstate);
      expect(interstate.totals.tax.amount).toBe(1890n);
    }),
  );
});

describe("RestaurantPos preset", () => {
  it.effect("applies line discounts, service charge, tax, and a post-tax tip", () =>
    Effect.gen(function* () {
      const state = makeState(CAD, [
        makeLine("line-1", "Burger", Count.each(1), makeMoney(CAD, 2000n), "standard"),
        makeLine("line-2", "Shared fries", Count.each(1), makeMoney(CAD, 1000n), "standard"),
        makeLine("line-3", "Wine", Count.each(1), makeMoney(CAD, 1500n), "standard"),
      ]);

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("hst", "HST", 0.13)])],
        "standard",
      );

      const options: RestaurantPos.RestaurantPosOptions = {
        taxTable: table,
        discounts: [
          Spec.DiscountPercentSpec.make({
            id: "happy-hour",
            label: "Happy hour wine",
            percent: 20,
            lineId: "line-3",
          }),
        ],
        serviceChargePercent: 10,
        serviceChargeTaxable: true,
        tipPercent: 15,
        tipBase: "post-tax",
        rounding: [CashRounding.rule("cash", makeMoney(CAD, 5n))],
      };

      const receipt = yield* RestaurantPos.checkout(state, options);

      expect(receipt.totals.gross.amount).toBe(4500n);
      expect(receipt.totals.discounts.amount).toBe(300n);
      expect(receipt.totals.fees.amount).toBe(420n);
      expect(receipt.fees[0]?.name).toBe("Service charge");
      expect(receipt.fees[0]?.isTaxable).toBe(true);
      expect(receipt.totals.tax.amount).toBe(601n);
      expect(receipt.totals.tip.amount).toBe(783n);
      expect(receipt.totals.grandTotal.amount).toBe(6004n);

      const cashReceipt = yield* RestaurantPos.checkout(state, { ...options, tender: "cash" });

      expect(cashReceipt.totals.rounding.amount).toBe(1n);
      expect(cashReceipt.totals.grandTotal.amount).toBe(6005n);

      const groups: ReadonlyArray<Split.SplitGroup> = [
        Split.groupWithShares("seat-1", [
          Split.share("line-1", 1),
          Split.share("line-2", "1/2"),
          Split.share("line-3", 1),
        ]),
        Split.groupWithShares("seat-2", [Split.share("line-2", "1/2")]),
      ];

      const splits = yield* Split.bySeat(cashReceipt, groups);
      const splitTotal = yield* Split.sum(splits);

      expect(splits.length).toBe(2);
      expect(Money.equal(splitTotal, cashReceipt.totals.grandTotal)).toBe(true);
      expect(RestaurantPos.rule).toBe(RestaurantPos.pipeline);
    }),
  );

  it.effect("supports a pre-tax tip base", () =>
    Effect.gen(function* () {
      const state = makeState(CAD, [
        makeLine("line-1", "Dinner", Count.each(1), makeMoney(CAD, 5000n), "standard"),
      ]);

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("hst", "HST", 0.13)])],
        "standard",
      );

      const receipt = yield* RestaurantPos.checkout(state, {
        taxTable: table,
        tipPercent: 15,
        tipBase: "pre-tax",
      });

      expect(receipt.totals.tax.amount).toBe(650n);
      expect(receipt.totals.tip.amount).toBe(750n);
      expect(receipt.totals.grandTotal.amount).toBe(6400n);
    }),
  );

  it.effect("wires price lists, trace, and typed tender settlement", () =>
    Effect.gen(function* () {
      const state = makeState(CAD, [
        Model.LineItem.make({
          id: "line-1",
          sku: "WINE",
          name: "Wine",
          quantity: Count.each(1),
          unitPrice: makeMoney(CAD, 1500n),
          modifiers: [],
          taxCategory: "standard",
        }),
      ]);

      const priceList = PriceList.PriceList.make({
        entries: [
          PriceList.PriceEntry.make({
            id: "wine-dine-in",
            sku: "WINE",
            unitPrice: makeMoney(CAD, 1350n),
            channel: "dine-in",
          }),
        ],
      });

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("hst", "HST", 0.13)])],
        "standard",
      );

      const options: RestaurantPos.RestaurantPosOptions = {
        taxTable: table,
        priceList,
        priceContext: PriceList.PriceContext.make({ channel: "dine-in" }),
        tipPercent: 10,
        tipBase: "pre-tax",
      };

      const traced = yield* RestaurantPos.checkoutWithTrace(state, options);

      expect(traced.receipt.lines[0]?.unitPrice.amount).toBe(1350n);
      expect(traced.trace[0]?.ruleId).toBe("price-list");
      expect(traced.trace[0]?._tag).toBe("Applied");

      const settlement = yield* RestaurantPos.settle(traced.receipt, [
        Tender.Card.make({
          id: "card-1",
          amount: traced.receipt.totals.grandTotal,
          reference: "auth-1",
        }),
      ]);

      expect(settlement.isSettled).toBe(true);
    }),
  );
});

interface RawLine {
  readonly unitPrice: bigint;
  readonly quantity: number;
}

interface PricingCase {
  readonly lines: ReadonlyArray<RawLine>;
  readonly percent: number;
}

const rawLineArb: Arbitrary.Arbitrary<RawLine> = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.schema(
      Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 100n, maximum: 10000n })),
    ),
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
  ]),
  ([unitPrice, quantity]) => ({ unitPrice, quantity }),
);

const pricingCaseArb: Arbitrary.Arbitrary<PricingCase> = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.array(rawLineArb, { minLength: 1, maxLength: 4 }),
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 }))),
  ]),
  ([lines, percent]) => ({ lines, percent }),
);

describe("preset property invariants", () => {
  it.effect.prop(
    "conserves money and allocates order discounts across lines",
    { raw: pricingCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const lines = Array.map(raw.lines, (line, index) =>
          makeLine(
            `line-${index + 1}`,
            `Item ${index + 1}`,
            Count.each(line.quantity),
            makeMoney(USD, line.unitPrice),
            "standard",
          ),
        );

        const state = makeState(USD, lines);

        const receipt = yield* Ecommerce.checkout(state, {
          taxTable: usTax,
          discounts: [
            Spec.DiscountPercentSpec.make({
              id: "order-percent",
              label: "Order percent",
              percent: raw.percent,
              allocate: true,
            }),
          ],
          fees: [
            Spec.FeeFixedSpec.make({
              id: "shipping",
              name: "Shipping",
              amount: "1.25",
              isTaxable: false,
              isDiscountable: false,
            }),
          ],
        });

        const afterDiscounts = yield* Money.subtract(
          receipt.totals.gross,
          receipt.totals.discounts,
        );

        const afterFees = yield* Money.add(afterDiscounts, receipt.totals.fees);
        const afterTax = yield* Money.add(afterFees, receipt.totals.tax);
        const afterRounding = yield* Money.add(afterTax, receipt.totals.rounding);
        const conserved = yield* Money.add(afterRounding, receipt.totals.tip);

        const assigned = Array.reduce(
          receipt.adjustments,
          0n,
          (total, adjustment) => total + adjustment.amount.amount,
        );

        return (
          Money.equal(conserved, receipt.totals.grandTotal) &&
          assigned === receipt.totals.discounts.amount &&
          Array.every(receipt.adjustments, (adjustment) => adjustment.lineId !== undefined) &&
          Money.isPositive(receipt.totals.grandTotal)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-presets" } },
  );
});

describe("preset helper cohesion", () => {
  it.effect("exposes exchange, receipt text, shift report, and tip pool helpers", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Tee", Count.each(2), makeMoney(USD, 2000n), "standard"),
      ]);

      const receipt = yield* Ecommerce.checkout(state, { taxTable: usTax });

      const settlement = yield* Ecommerce.settle(receipt, [
        Tender.Card.make({
          id: "card-1",
          amount: receipt.totals.grandTotal,
          reference: "auth-helper",
        }),
      ]);

      const exchange = yield* Ecommerce.exchange({
        returnedCredit: makeMoney(USD, 1000n),
        replacementTotal: makeMoney(USD, 1200n),
        issueStoreCredit: true,
      });

      expect(exchange.netBalanceDue.amount).toBe(200n);
      expect(Ecommerce.exchange).toBe(Ecommerce.evaluateExchange);
      expect(RetailPos.exchange).toBe(RetailPos.evaluateExchange);
      expect(RestaurantPos.exchange).toBe(RestaurantPos.evaluateExchange);
      expect(Ecommerce.renderReceipt).toBe(Ecommerce.renderReceiptText);
      expect(Ecommerce.renderReceipt).toBe(RetailPos.renderReceipt);
      expect(Ecommerce.renderReceipt).toBe(RestaurantPos.renderReceipt);
      expect(Ecommerce.summarizeShift).toBe(RetailPos.summarizeShift);
      expect(Ecommerce.summarizeShift).toBe(RestaurantPos.summarizeShift);
      expect(RestaurantPos.distributeTips).toBe(RestaurantPos.tipPool);

      const receiptLines = Ecommerce.renderReceipt(
        receipt,
        {
          width: 32,
          headerLines: ["Helper test"],
          footerLines: ["Thanks"],
        },
        settlement,
      );

      expect(receiptLines.length).toBeGreaterThan(0);
      expect(Array.every(receiptLines, (line) => line.length <= 32)).toBe(true);

      const shift = yield* Ecommerce.summarizeShift(
        ShiftReport.ShiftInput.make({
          currency: USD,
          receipts: [receipt],
          settlements: [settlement],
        }),
      );

      expect(shift.receiptCount).toBe(1);
      expect(
        Array.some(
          shift.tenderTotals,
          (tender) =>
            tender.kind === "card" && tender.amount.amount === receipt.totals.grandTotal.amount,
        ),
      ).toBe(true);

      const payouts = yield* RestaurantPos.distributeTips(makeMoney(USD, 1000n), [
        {
          staffId: "alice",
          role: "server",
          hoursWorked: Duration.hours(1),
          weight: 1,
        },
        {
          staffId: "bob",
          role: "bartender",
          hoursWorked: Duration.hours(1),
          weight: 1,
        },
      ]);

      expect(Array.map(payouts, (payout) => payout.amount.amount)).toEqual([500n, 500n]);
    }),
  );
});
