// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import * as Ledger from "@recipt/core/Ledger";
import * as Model from "@recipt/core/Model";
import * as Spec from "@recipt/core/Spec";
import * as Tax from "@recipt/core/Tax";
import { USD } from "@recipt/money/currencies/USD";
import type { InvalidAmountError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Ecommerce from "@recipt/presets/Ecommerce";
import * as Count from "@recipt/units/Count";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Rational from "effect/Rational";

const formatMoney = (money: Money.Money<string>): Effect.Effect<string, InvalidAmountError> =>
  Effect.map(Money.toDecimal(money), (decimal) => `${money.currency.code} ${decimal}`);

const formatQuantity = (line: Model.LineItem): string =>
  `${Rational.format(line.quantity.value)} ${line.quantity.unit.symbol}`;

const program = Effect.gen(function* () {
  const teePrice = yield* Money.fromMinorUnits(USD, 2499n);
  const mugPrice = yield* Money.fromMinorUnits(USD, 1200n);
  const capPrice = yield* Money.fromMinorUnits(USD, 1800n);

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

  const options: Ecommerce.EcommerceOptions = {
    taxTable,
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

  yield* Ledger.assertBalanced(receipt);

  const lineRows = yield* Effect.forEach(
    receipt.lines,
    (line) =>
      Effect.gen(function* () {
        const gross = yield* Ledger.lineGross(line);
        const amount = yield* formatMoney(gross);

        return `${line.name} x ${formatQuantity(line)}  ${amount}`;
      }),
    { concurrency: 1 },
  );

  const adjustmentRows = yield* Effect.forEach(
    receipt.adjustments,
    (adjustment) =>
      Effect.gen(function* () {
        const amount = yield* formatMoney(adjustment.amount);
        const scope = adjustment.lineId ?? "order";

        return `  discount/${scope}: ${adjustment.label} -${amount}`;
      }),
    { concurrency: 1 },
  );

  const feeRows = yield* Effect.forEach(
    receipt.fees,
    (fee) =>
      Effect.gen(function* () {
        const amount = yield* formatMoney(fee.amount);

        return `  fee: ${fee.name} +${amount}`;
      }),
    { concurrency: 1 },
  );

  const taxRows = yield* Effect.forEach(
    receipt.taxLines,
    (taxLine) =>
      Effect.gen(function* () {
        const amount = yield* formatMoney(taxLine.amount);

        return `  tax/${taxLine.name} on ${taxLine.id}: +${amount}`;
      }),
    { concurrency: 1 },
  );

  const grossText = yield* formatMoney(receipt.totals.gross);
  const discountsText = yield* formatMoney(receipt.totals.discounts);
  const feesText = yield* formatMoney(receipt.totals.fees);
  const taxText = yield* formatMoney(receipt.totals.tax);
  const totalText = yield* formatMoney(receipt.totals.grandTotal);

  const rows = Array.appendAll(
    [
      "Recipt ecommerce checkout",
      "-------------------------",
      ...lineRows,
      ...adjustmentRows,
      ...feeRows,
      ...taxRows,
      "-------------------------",
      `Gross:      ${grossText}`,
      `Discounts: -${discountsText}`,
      `Fees:      +${feesText}`,
      `Tax:       +${taxText}`,
      `Total:      ${totalText}`,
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
