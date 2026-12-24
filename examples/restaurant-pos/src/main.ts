// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import * as CashRounding from "@recipt/core/CashRounding";
import * as Ledger from "@recipt/core/Ledger";
import * as Model from "@recipt/core/Model";
import * as PriceList from "@recipt/core/PriceList";
import * as Refund from "@recipt/core/Refund";
import * as Spec from "@recipt/core/Spec";
import * as Split from "@recipt/core/Split";
import * as Tax from "@recipt/core/Tax";
import * as Tender from "@recipt/core/Tender";
import { CAD } from "@recipt/money/currencies/CAD";
import type { InvalidAmountError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as RestaurantPos from "@recipt/presets/RestaurantPos";
import * as Count from "@recipt/units/Count";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";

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

  const flattenedLineRows = yield* Effect.forEach(
    receipt.lines,
    (line) =>
      Effect.gen(function* () {
        const gross = yield* Ledger.lineGross(line);
        const amount = yield* formatMoney(gross);
        const head = `${line.name} x ${Rational.format(line.quantity.value)} ${line.quantity.unit.symbol}  ${amount}`;

        const modifiers = yield* Effect.forEach(
          line.modifiers,
          (modifier) =>
            Effect.gen(function* () {
              const modifierAmount = yield* Ledger.modifierAmount(modifier);
              const formatted = yield* formatMoney(modifierAmount);

              return `    + ${modifier.name} x ${Rational.format(modifier.quantity.value)}  ${formatted}`;
            }),
          { concurrency: 1 },
        );

        return Array.prepend(modifiers, head);
      }),
    { concurrency: 1 },
  );

  const lineRows = Array.flatten(flattenedLineRows);

  const adjustmentRows = yield* Effect.forEach(
    receipt.adjustments,
    (adjustment) =>
      Effect.gen(function* () {
        const amount = yield* formatMoney(adjustment.amount);

        return `  discount/${adjustment.lineId ?? "order"}: ${adjustment.label} -${amount}`;
      }),
    { concurrency: 1 },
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

  const grossText = yield* formatMoney(receipt.totals.gross);
  const discountsText = yield* formatMoney(receipt.totals.discounts);
  const feesText = yield* formatMoney(receipt.totals.fees);
  const taxText = yield* formatMoney(receipt.totals.tax);
  const tipText = yield* formatMoney(receipt.totals.tip);
  const roundingText = yield* formatMoney(receipt.totals.rounding);
  const totalText = yield* formatMoney(receipt.totals.grandTotal);
  const refundText = yield* formatMoney(refund.amount);
  const paidText = yield* formatMoney(settlement.amountPaid);
  const changeText = yield* formatMoney(settlement.changeDue);
  const balanceText = yield* formatMoney(settlement.balanceDue);

  const rows = [
    "Recipt restaurant POS",
    "---------------------",
    ...lineRows,
    ...adjustmentRows,
    "---------------------",
    `Gross:          ${grossText}`,
    `Discounts:     -${discountsText}`,
    `Service charge:+${feesText}`,
    `Tax:           +${taxText}`,
    `Tip (post-tax):+${tipText}`,
    `Cash rounding: ${roundingText}`,
    `Total:          ${totalText}`,
    "---------------------",
    "Split by seat:",
    ...splitRows,
    `Split sum:      ${totalText} (balanced)`,
    `Refund ${refund.lines[0]?.lineId ?? "line"}: ${refundText}`,
    "---------------------",
    "Rule trace:",
    ...traceRows,
    ...hintRows,
    "---------------------",
    `Settlement paid: ${paidText}, change: ${changeText}, balance: ${balanceText}`,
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
