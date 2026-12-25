// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import * as CashRounding from "@potion.run/receipt/CashRounding";
import * as Exchange from "@potion.run/receipt/Exchange";
import * as Ledger from "@potion.run/receipt/Ledger";
import * as Model from "@potion.run/receipt/Model";
import { CAD } from "@potion.run/receipt/money/currencies/CAD";
import type { InvalidAmountError } from "@potion.run/receipt/money/Error";
import * as Money from "@potion.run/receipt/money/Money";
import * as RestaurantPos from "@potion.run/receipt/presets/RestaurantPos";
import * as PriceList from "@potion.run/receipt/PriceList";
import * as Refund from "@potion.run/receipt/Refund";
import * as ShiftReport from "@potion.run/receipt/ShiftReport";
import * as Spec from "@potion.run/receipt/Spec";
import * as Split from "@potion.run/receipt/Split";
import * as Tax from "@potion.run/receipt/Tax";
import * as Tender from "@potion.run/receipt/Tender";
import * as Count from "@potion.run/receipt/units/Count";
import * as Duration from "@potion.run/receipt/units/Duration";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";

const formatMoney = (money: Money.Money<string>): Effect.Effect<string, InvalidAmountError> =>
  Effect.map(Money.toDecimal(money), (decimal) => `${money.currency.code} ${decimal}`);

const program = Effect.gen(function* () {
  const burgerPrice = yield* Money.fromMinorUnits(CAD, 1850n);
  const cheesePrice = yield* Money.fromMinorUnits(CAD, 200n);
  const baconPrice = yield* Money.fromMinorUnits(CAD, 250n);
  const winePrice = yield* Money.fromMinorUnits(CAD, 1400n);
  const wineMenuPrice = yield* Money.fromMinorUnits(CAD, 1350n);
  const salmonPrice = yield* Money.fromMinorUnits(CAD, 2600n);
  const friesPrice = yield* Money.fromMinorUnits(CAD, 950n);
  const cashIncrement = yield* Money.fromMinorUnits(CAD, 5n);
  const cardAmount = yield* Money.fromMinorUnits(CAD, 3000n);

  const priceList = PriceList.PriceList.make({
    id: "dine-in",
    entries: [
      PriceList.PriceEntry.make({
        id: "wine-dine-in",
        sku: "WINE",
        unitPrice: wineMenuPrice,
        priority: 1,
        channel: "dine-in",
      }),
    ],
  });

  const state = Model.PricingState.make({
    currency: CAD,
    lines: [
      Model.LineItem.make({
        id: "seat-1-burger",
        name: "Cheeseburger",
        quantity: Count.each(1),
        unitPrice: burgerPrice,
        modifiers: [
          Model.Modifier.make({
            id: "mod-cheese",
            name: "Aged cheddar",
            unitPrice: cheesePrice,
            quantity: Count.each(1),
          }),
          Model.Modifier.make({
            id: "mod-bacon",
            name: "Smoked bacon",
            unitPrice: baconPrice,
            quantity: Count.each(1),
          }),
        ],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "seat-1-wine",
        sku: "WINE",
        name: "House red wine",
        quantity: Count.each(1),
        unitPrice: winePrice,
        modifiers: [],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "seat-2-salmon",
        name: "Grilled salmon",
        quantity: Count.each(1),
        unitPrice: salmonPrice,
        modifiers: [],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "shared-fries",
        name: "Truffle fries",
        quantity: Count.each(1),
        unitPrice: friesPrice,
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
    [Tax.category("standard", [Tax.exclusiveRate("hst", "HST", 0.13)])],
    "standard",
  );

  const options: RestaurantPos.RestaurantPosOptions = {
    taxTable,
    priceList,
    priceContext: PriceList.PriceContext.make({ channel: "dine-in" }),
    priceStrategy: "priority",
    discounts: [
      Spec.DiscountPercentSpec.make({
        id: "happy-hour-wine",
        label: "Happy hour wine",
        percent: 20,
        lineId: "seat-1-wine",
      }),
    ],
    serviceChargePercent: 10,
    serviceChargeTaxable: true,
    tipPercent: 18,
    tipBase: "post-tax",
    rounding: [CashRounding.rule("cash", cashIncrement)],
    tender: "cash",
  };

  const traced = yield* RestaurantPos.checkoutWithTrace(state, options);
  const receipt = traced.receipt;

  yield* Ledger.assertBalanced(receipt);

  const groups: ReadonlyArray<Split.SplitGroup> = [
    Split.groupWithShares("seat-1", [
      Split.share("seat-1-burger", 1),
      Split.share("shared-fries", "1/2"),
      Split.share("seat-1-wine", 1),
    ]),
    Split.groupWithShares("seat-2", [
      Split.share("shared-fries", "1/2"),
      Split.share("seat-2-salmon", 1),
    ]),
  ];

  const splits = yield* Split.bySeat(receipt, groups);
  const splitTotal = yield* Split.sum(splits);
  const reconciled = Money.equal(splitTotal, receipt.totals.grandTotal);

  if (!reconciled) {
    return yield* Effect.die("Split totals do not match the receipt grand total");
  }

  const refund = yield* Refund.line(receipt, "seat-2-salmon", "refund-salmon");

  const cashAmount = yield* Money.subtract(receipt.totals.grandTotal, cardAmount);

  const tenders: ReadonlyArray<Tender.Tender> = [
    Tender.Card.make({
      id: "card-1",
      amount: cardAmount,
      reference: "auth-2201",
    }),
    Tender.Cash.make({
      id: "cash-1",
      amount: cashAmount,
    }),
  ];

  const settlement = yield* RestaurantPos.settle(receipt, tenders);

  const receiptLines = RestaurantPos.renderReceipt(
    receipt,
    {
      width: 42,
      headerLines: ["Recipt restaurant POS", "Table 4"],
      footerLines: ["Thank you for dining with us"],
    },
    settlement,
  );

  const splitRows = yield* Effect.forEach(
    splits,
    (split) =>
      Effect.gen(function* () {
        const amount = yield* formatMoney(split.amount);

        return `  ${split.label}: ${amount}`;
      }),
    { concurrency: 1 },
  );

  const replacementState = Model.PricingState.make({
    currency: CAD,
    lines: [
      Model.LineItem.make({
        id: "replacement-1",
        name: "Truffle fries",
        quantity: Count.each(1),
        unitPrice: friesPrice,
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

  const replacementReceipt = yield* RestaurantPos.checkout(replacementState, {
    taxTable,
    tipPercent: 18,
    tipBase: "post-tax",
  });

  const exchange = yield* RestaurantPos.exchange({
    returned: receipt,
    returnedLineIds: ["seat-2-salmon"],
    replacement: replacementReceipt,
    restockingFee: Exchange.fixed(cashIncrement, false),
    issueStoreCredit: true,
  });

  const payouts = yield* RestaurantPos.distributeTips(
    receipt.totals.tip,
    [
      {
        staffId: "server-1",
        role: "server",
        hoursWorked: Duration.hours(6),
        weight: 1,
      },
      {
        staffId: "server-2",
        role: "server",
        hoursWorked: Duration.hours(5),
        weight: 1,
      },
      {
        staffId: "bartender-1",
        role: "bartender",
        hoursWorked: Duration.hours(4),
        weight: 1.25,
      },
    ],
    "highest-value",
  );

  const openingFloat = yield* Money.fromMinorUnits(CAD, 10000n);
  const payIn = yield* Money.fromMinorUnits(CAD, 2000n);
  const payOut = yield* Money.fromMinorUnits(CAD, 500n);
  const cashDrop = yield* Money.fromMinorUnits(CAD, 4000n);

  const drawerEvents: ReadonlyArray<ShiftReport.DrawerEvent> = [
    ShiftReport.OpeningFloat.make({ id: "opening", amount: openingFloat }),
    ShiftReport.PayIn.make({ id: "pay-in", amount: payIn }),
    ShiftReport.PayOut.make({ id: "pay-out", amount: payOut }),
    ShiftReport.CashDrop.make({ id: "cash-drop", amount: cashDrop }),
  ];

  const baseShift = yield* RestaurantPos.summarizeShift(
    ShiftReport.ShiftInput.make({
      currency: CAD,
      receipts: [receipt],
      settlements: [settlement],
      refunds: [refund],
      drawerEvents,
    }),
  );

  const shift = yield* RestaurantPos.summarizeShift(
    ShiftReport.ShiftInput.make({
      currency: CAD,
      receipts: [receipt],
      settlements: [settlement],
      refunds: [refund],
      drawerEvents,
      countedCash: baseShift.expectedCashDrawer,
    }),
  );

  const payoutRows = yield* Effect.forEach(
    payouts,
    (payout) =>
      Effect.gen(function* () {
        const amount = yield* formatMoney(payout.amount);

        return `  ${payout.staffId} (${payout.role}): ${amount}`;
      }),
    { concurrency: 1 },
  );

  const traceRows = Array.map(traced.trace, (entry) => {
    if (Predicate.isTagged(entry, "Skipped")) {
      return `  skipped/${entry.ruleId}: ${entry.reason}`;
    }

    if (Predicate.isTagged(entry, "LostCompetition")) {
      return `  lost/${entry.ruleId} -> ${entry.winnerId}`;
    }

    return `  applied/${entry.ruleId}`;
  });

  const hintRows = Array.map(traced.hints, (hint) => `  hint: ${hint}`);

  const totalText = yield* formatMoney(receipt.totals.grandTotal);
  const tipText = yield* formatMoney(receipt.totals.tip);
  const refundText = yield* formatMoney(refund.amount);
  const exchangeCreditText = yield* formatMoney(exchange.returnedCredit);
  const exchangeFeeText = yield* formatMoney(exchange.restockingFee);
  const exchangeReplacementText = yield* formatMoney(exchange.replacementTotal);
  const exchangeBalanceText = yield* formatMoney(exchange.netBalanceDue);
  const exchangeRefundText = yield* formatMoney(exchange.netRefundDue);
  const exchangeStoreCreditText = yield* formatMoney(exchange.storeCreditIssued);
  const expectedCashText = yield* formatMoney(shift.expectedCashDrawer);
  const countedCashText = yield* formatMoney(shift.countedCash);
  const varianceText = yield* formatMoney(shift.overShortVariance);

  const rows = [
    ...receiptLines,
    "",
    "Split by seat:",
    ...splitRows,
    `Split sum: ${totalText} (balanced)`,
    `Refund ${refund.lines[0]?.lineId ?? "line"}: ${refundText}`,
    "",
    "Exchange:",
    `Returned credit: ${exchangeCreditText}`,
    `Restocking fee:  ${exchangeFeeText}`,
    `Replacement:     ${exchangeReplacementText}`,
    `Balance due:     ${exchangeBalanceText}`,
    `Refund due:      ${exchangeRefundText}`,
    `Store credit:    ${exchangeStoreCreditText}`,
    "",
    "Tip pool:",
    ...payoutRows,
    `Tip pool total: ${tipText}`,
    "",
    "Shift report:",
    `Receipts: ${shift.receiptCount}, settlements: ${shift.settlementCount}, refunds: ${shift.refundCount}`,
    `Expected cash drawer: ${expectedCashText}`,
    `Counted cash: ${countedCashText}`,
    `Over/short variance: ${varianceText}`,
    "",
    "Rule trace:",
    ...traceRows,
    ...hintRows,
  ];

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
