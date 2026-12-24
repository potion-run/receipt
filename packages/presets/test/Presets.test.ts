// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import * as CashRounding from "@recipt/core/CashRounding";
import * as Ledger from "@recipt/core/Ledger";
import * as Model from "@recipt/core/Model";
import * as Spec from "@recipt/core/Spec";
import * as Split from "@recipt/core/Split";
import * as Tax from "@recipt/core/Tax";
import { CAD } from "@recipt/money/currencies/CAD";
import { GBP } from "@recipt/money/currencies/GBP";
import { USD } from "@recipt/money/currencies/USD";
import type { Currency } from "@recipt/money/Currency";
import * as Money from "@recipt/money/Money";
import * as Count from "@recipt/units/Count";
import * as Mass from "@recipt/units/Mass";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as Ecommerce from "../src/Ecommerce.ts";
import * as RestaurantPos from "../src/RestaurantPos.ts";
import * as RetailPos from "../src/RetailPos.ts";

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
  it("applies serializable promotions, shipping, and sales tax to a cart", () => {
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

    const receipt = Effect.runSync(Ecommerce.checkout(state, options));

    expect(receipt.lines.length).toBe(2);
    expect(receipt.adjustments.length).toBe(3);
    expect(Array.every(receipt.adjustments, (adjustment) => adjustment.lineId !== undefined)).toBe(
      true,
    );
    expect(receipt.totals.gross.amount).toBe(8598n);
    expect(receipt.totals.discounts.amount).toBe(2060n);
    expect(receipt.fees.length).toBe(1);
    expect(receipt.fees[0]?.name).toBe("Standard shipping");
    expect(receipt.fees[0]?.amount.amount).toBe(595n);
    expect(receipt.taxLines.length).toBe(2);
    expect(receipt.totals.tax.amount).toBe(539n);
    expect(receipt.totals.grandTotal.amount).toBe(7672n);
    expect(Effect.runSync(Ledger.assertBalanced(receipt))).toBeUndefined();
    expect(Ecommerce.rule).toBe(Ecommerce.pipeline);
  });

  it("supports tax-inclusive VAT checkouts", () => {
    const state = makeState(GBP, [
      makeLine("line-1", "Coat", Count.each(1), makeMoney(GBP, 12000n), "standard"),
    ]);

    const table = Tax.table(
      [Tax.category("standard", [Tax.inclusiveRate("vat", "VAT", 0.2)])],
      "standard",
    );

    const receipt = Effect.runSync(
      Ecommerce.checkout(state, {
        taxTable: table,
        discounts: [
          Spec.DiscountPercentSpec.make({
            id: "sale",
            label: "Sale 10%",
            percent: 10,
            allocate: true,
          }),
        ],
      }),
    );

    expect(receipt.totals.discounts.amount).toBe(1200n);
    expect(receipt.totals.tax.amount).toBe(1800n);
    expect(receipt.totals.grandTotal.amount).toBe(10800n);
  });
});

describe("RetailPos preset", () => {
  it("prices weighted goods and applies tender-specific cash rounding", () => {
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

    const cashReceipt = Effect.runSync(RetailPos.checkout(state, options));
    const cardReceipt = Effect.runSync(RetailPos.checkout(state, { ...options, tender: "card" }));

    expect(cashReceipt.totals.gross.amount).toBe(1050n);
    expect(cashReceipt.totals.discounts.amount).toBe(105n);
    expect(cashReceipt.totals.fees.amount).toBe(25n);
    expect(cashReceipt.totals.tax.amount).toBe(47n);
    expect(cashReceipt.totals.rounding.amount).toBe(-2n);
    expect(cashReceipt.totals.grandTotal.amount).toBe(1015n);
    expect(cardReceipt.totals.rounding.amount).toBe(0n);
    expect(cardReceipt.totals.grandTotal.amount).toBe(1017n);
    expect(RetailPos.rule).toBe(RetailPos.pipeline);
  });
});

describe("RestaurantPos preset", () => {
  it("applies line discounts, service charge, tax, and a post-tax tip", () => {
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

    const receipt = Effect.runSync(RestaurantPos.checkout(state, options));

    expect(receipt.totals.gross.amount).toBe(4500n);
    expect(receipt.totals.discounts.amount).toBe(300n);
    expect(receipt.totals.fees.amount).toBe(420n);
    expect(receipt.fees[0]?.name).toBe("Service charge");
    expect(receipt.fees[0]?.isTaxable).toBe(true);
    expect(receipt.totals.tax.amount).toBe(546n);
    expect(receipt.totals.tip.amount).toBe(775n);
    expect(receipt.totals.grandTotal.amount).toBe(5941n);

    const cashReceipt = Effect.runSync(
      RestaurantPos.checkout(state, { ...options, tender: "cash" }),
    );

    expect(cashReceipt.totals.rounding.amount).toBe(-1n);
    expect(cashReceipt.totals.grandTotal.amount).toBe(5940n);

    const groups: ReadonlyArray<Split.SplitGroup> = [
      Split.groupWithShares("seat-1", [
        Split.share("line-1", 1),
        Split.share("line-2", "1/2"),
        Split.share("line-3", 1),
      ]),
      Split.groupWithShares("seat-2", [Split.share("line-2", "1/2")]),
    ];

    const splits = Effect.runSync(Split.bySeat(cashReceipt, groups));
    const splitTotal = Effect.runSync(Split.sum(splits));

    expect(splits.length).toBe(2);
    expect(Money.equal(splitTotal, cashReceipt.totals.grandTotal)).toBe(true);
    expect(RestaurantPos.rule).toBe(RestaurantPos.pipeline);
  });

  it("supports a pre-tax tip base", () => {
    const state = makeState(CAD, [
      makeLine("line-1", "Dinner", Count.each(1), makeMoney(CAD, 5000n), "standard"),
    ]);

    const table = Tax.table(
      [Tax.category("standard", [Tax.exclusiveRate("hst", "HST", 0.13)])],
      "standard",
    );

    const receipt = Effect.runSync(
      RestaurantPos.checkout(state, {
        taxTable: table,
        tipPercent: 15,
        tipBase: "pre-tax",
      }),
    );

    expect(receipt.totals.tax.amount).toBe(650n);
    expect(receipt.totals.tip.amount).toBe(750n);
    expect(receipt.totals.grandTotal.amount).toBe(6400n);
  });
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

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 40,
      seed: "recipt-presets",
    }),
  );

  expect(result._tag).toBe("Passed");
};

describe("preset property invariants", () => {
  it("conserves money and allocates order discounts across lines", () => {
    runProperty(pricingCaseArb, (raw) =>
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
    );
  });
});
