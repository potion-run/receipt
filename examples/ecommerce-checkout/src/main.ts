// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import * as Discount from "@potion.run/receipt/Discount";
import * as Exchange from "@potion.run/receipt/Exchange";
import * as Ledger from "@potion.run/receipt/Ledger";
import * as Model from "@potion.run/receipt/Model";
import { USD } from "@potion.run/receipt/money/currencies/USD";
import type { InvalidAmountError } from "@potion.run/receipt/money/Error";
import * as Money from "@potion.run/receipt/money/Money";
import * as Ecommerce from "@potion.run/receipt/presets/Ecommerce";
import * as PriceList from "@potion.run/receipt/PriceList";
import * as PromoSolver from "@potion.run/receipt/PromoSolver";
import * as ShiftReport from "@potion.run/receipt/ShiftReport";
import * as Shipment from "@potion.run/receipt/Shipment";
import * as Spec from "@potion.run/receipt/Spec";
import * as Tax from "@potion.run/receipt/Tax";
import * as Tender from "@potion.run/receipt/Tender";
import * as Count from "@potion.run/receipt/units/Count";
import * as Length from "@potion.run/receipt/units/Length";
import * as Mass from "@potion.run/receipt/units/Mass";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";

const formatMoney = (money: Money.Money<string>): Effect.Effect<string, InvalidAmountError> =>
  Effect.map(Money.toDecimal(money), (decimal) => `${money.currency.code} ${decimal}`);

const program = Effect.gen(function* () {
  const teePrice = yield* Money.fromMinorUnits(USD, 2499n);
  const mugPrice = yield* Money.fromMinorUnits(USD, 1200n);
  const mugVipPrice = yield* Money.fromMinorUnits(USD, 1050n);
  const capPrice = yield* Money.fromMinorUnits(USD, 1800n);
  const shippingBase = yield* Money.fromMinorUnits(USD, 500n);
  const shippingPerKilogram = yield* Money.fromMinorUnits(USD, 200n);
  const freeShippingThreshold = yield* Money.fromMinorUnits(USD, 10000n);
  const giftCardAmount = yield* Money.fromMinorUnits(USD, 2000n);
  const exclusiveOrderDiscount = yield* Money.fromMinorUnits(USD, 1000n);

  const priceList = PriceList.PriceList.make({
    id: "web-vip",
    entries: [
      PriceList.PriceEntry.make({
        id: "mug-web",
        sku: "MUG",
        unitPrice: mugPrice,
        priority: 0,
        channel: "web",
      }),
      PriceList.PriceEntry.make({
        id: "mug-vip",
        sku: "MUG",
        unitPrice: mugVipPrice,
        priority: 10,
        channel: "web",
        customerGroup: "vip",
      }),
    ],
  });

  const state = Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "line-1",
        sku: "TEE",
        name: "Organic cotton tee",
        quantity: Count.each(2),
        unitPrice: teePrice,
        modifiers: [],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "line-2",
        sku: "MUG",
        name: "Ceramic mug",
        quantity: Count.each(3),
        unitPrice: mugPrice,
        modifiers: [],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "line-3",
        sku: "CAP",
        name: "Canvas cap",
        quantity: Count.each(1),
        unitPrice: capPrice,
        modifiers: [],
        taxCategory: "standard",
      }),
    ],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

  const taxTable = Tax.table(
    [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.0825)])],
    "standard",
  );

  const shippingRate = Shipment.VolumetricRate.make({
    id: "standard-parcel",
    name: "Standard parcel",
    baseFee: shippingBase,
    perKilogram: shippingPerKilogram,
    divisor: 5000,
  });

  const parcel = Shipment.Shipment.make({
    id: "parcel-1",
    type: "ship",
    lineIds: ["line-1", "line-2", "line-3"],
    weight: Mass.kg(1.4),
    dimensions: Shipment.ShipmentDimensions.make({
      length: Length.cm(35),
      width: Length.cm(25),
      height: Length.cm(10),
    }),
    method: "Standard shipping",
    isTaxable: true,
  });

  const promotions: ReadonlyArray<PromoSolver.PromotionCandidate> = [
    {
      id: "tee-15",
      label: "Tee 15% off",
      promotionClass: "product",
      combinesWith: PromoSolver.CombinesWith.make({
        product: true,
        order: false,
        shipping: true,
      }),
      rule: Discount.linePercent(15, "line-1", "Tee 15% off", "tee-15"),
      priority: 2,
    },
    {
      id: "order-exclusive",
      label: "Exclusive $10 off",
      promotionClass: "order",
      combinesWith: PromoSolver.CombinesWith.make({
        product: false,
        order: false,
        shipping: false,
      }),
      rule: Discount.fixed(exclusiveOrderDiscount, "Exclusive $10 off", "order-exclusive"),
      priority: 10,
      exclusiveGroup: "order-exclusive",
    },
    {
      id: "shipping-50",
      label: "Half-price shipping",
      promotionClass: "shipping",
      combinesWith: PromoSolver.CombinesWith.make({
        product: true,
        order: false,
        shipping: false,
      }),
      rule: Shipment.shippingDiscountPercent(50, "Half-price shipping", "shipping-50"),
      priority: 1,
    },
  ];

  const options: Ecommerce.EcommerceOptions = {
    taxTable,
    priceList,
    priceContext: PriceList.PriceContext.make({ channel: "web", customerGroup: "vip" }),
    priceStrategy: "priority",
    promotions,
    discounts: [
      Spec.DiscountPercentSpec.make({
        id: "welcome",
        label: "Welcome 10%",
        percent: 10,
        allocate: true,
        condition: Spec.MinSubtotalConditionSpec.make({ minimumAmount: "50.00" }),
      }),
      Spec.DiscountBuyXGetYSpec.make({
        id: "mug-b2g1",
        label: "Mug buy 2 get 1",
        buyQuantity: 2,
        getQuantity: 1,
        sku: "MUG",
      }),
    ],
    shipments: [parcel],
    shippingCalculator: Shipment.volumetricWeightRate(shippingRate),
    freeShippingThreshold,
    freeShippingMode: "post-discount",
  };

  const traced = yield* Ecommerce.checkoutWithTrace(state, options);
  const receipt = traced.receipt;

  yield* Ledger.assertBalanced(receipt);

  const cardAmount = yield* Money.subtract(receipt.totals.grandTotal, giftCardAmount);

  const tenders: ReadonlyArray<Tender.Tender> = [
    Tender.GiftCard.make({
      id: "gift-1",
      amount: giftCardAmount,
      code: "RECIPT-GIFT",
    }),
    Tender.Card.make({
      id: "card-1",
      amount: cardAmount,
      reference: "auth-1042",
    }),
  ];

  const settlement = yield* Ecommerce.settle(receipt, tenders);

  const receiptLines = Ecommerce.renderReceipt(
    receipt,
    {
      width: 42,
      headerLines: ["Recipt ecommerce checkout", "Order #1001"],
      footerLines: ["Thank you for shopping with Recipt"],
    },
    settlement,
  );

  const replacementState = Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "replacement-1",
        sku: "CAP",
        name: "Canvas cap",
        quantity: Count.each(1),
        unitPrice: capPrice,
        modifiers: [],
        taxCategory: "standard",
      }),
    ],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

  const replacementReceipt = yield* Ecommerce.checkout(replacementState, { taxTable });

  const exchange = yield* Ecommerce.exchange({
    returned: receipt,
    returnedLineIds: ["line-2"],
    replacement: replacementReceipt,
    restockingFee: Exchange.percent(10, false),
    issueStoreCredit: true,
  });

  const shift = yield* Ecommerce.summarizeShift(
    ShiftReport.ShiftInput.make({
      currency: USD,
      receipts: [receipt],
      settlements: [settlement],
    }),
  );

  const exchangeCreditText = yield* formatMoney(exchange.returnedCredit);
  const exchangeFeeText = yield* formatMoney(exchange.restockingFee);
  const exchangeReplacementText = yield* formatMoney(exchange.replacementTotal);
  const exchangeBalanceText = yield* formatMoney(exchange.netBalanceDue);
  const exchangeRefundText = yield* formatMoney(exchange.netRefundDue);
  const exchangeStoreCreditText = yield* formatMoney(exchange.storeCreditIssued);
  const expectedCashText = yield* formatMoney(shift.expectedCashDrawer);
  const varianceText = yield* formatMoney(shift.overShortVariance);

  const tenderRows = yield* Effect.forEach(
    shift.tenderTotals,
    (tender) =>
      Effect.gen(function* () {
        const amount = yield* formatMoney(tender.amount);

        return `  ${tender.kind}: ${amount}`;
      }),
    { concurrency: 1 },
  );

  const traceRows = Array.map(traced.trace, (entry) => {
    const label =
      entry.ruleLabel === undefined ? entry.ruleId : `${entry.ruleId} (${entry.ruleLabel})`;

    if (Predicate.isTagged(entry, "Skipped")) {
      return `  skipped/${label}: ${entry.reason}`;
    }

    if (Predicate.isTagged(entry, "LostCompetition")) {
      return `  lost/${label} -> ${entry.winnerId}`;
    }

    return `  applied/${label}`;
  });

  const promotionIds = Array.map(promotions, (promotion) => promotion.id);

  const promotionRows = Array.flatMap(traced.trace, (entry) => {
    if (!Array.some(promotionIds, (id) => id === entry.ruleId)) {
      return [];
    }

    const label =
      entry.ruleLabel === undefined ? entry.ruleId : `${entry.ruleId} (${entry.ruleLabel})`;

    if (Predicate.isTagged(entry, "Skipped")) {
      return [`  skipped/${label}: ${entry.reason}`];
    }

    if (Predicate.isTagged(entry, "LostCompetition")) {
      return [`  lost/${label} -> ${entry.winnerId}`];
    }

    return [`  applied/${label}`];
  });

  const hintRows = Array.map(traced.hints, (hint) => `  hint: ${hint}`);

  const rows = Array.appendAll(
    [
      ...receiptLines,
      "",
      "Exchange:",
      `Returned credit: ${exchangeCreditText}`,
      `Restocking fee:  ${exchangeFeeText}`,
      `Replacement:     ${exchangeReplacementText}`,
      `Balance due:     ${exchangeBalanceText}`,
      `Refund due:      ${exchangeRefundText}`,
      `Store credit:    ${exchangeStoreCreditText}`,
      "",
      "Shift report:",
      `Receipts: ${shift.receiptCount}, settlements: ${shift.settlementCount}`,
      ...tenderRows,
      `Expected cash drawer: ${expectedCashText}`,
      `Over/short variance:  ${varianceText}`,
      "",
      "Promotion solver:",
      ...promotionRows,
      "",
      "Rule trace:",
      ...traceRows,
      ...hintRows,
    ],
    [`Items: ${receipt.lines.length}, adjustments: ${receipt.adjustments.length}`],
  );

  yield* Effect.sync(() => {
    process.stdout.write(`${Array.join(rows, "\n")}\n`);
  });

  return receipt;
});

const exit = await Effect.runPromiseExit(program);

if (Exit.isFailure(exit)) {
  process.exitCode = 1;
  process.stderr.write(`${String(exit.cause)}\n`);
}
