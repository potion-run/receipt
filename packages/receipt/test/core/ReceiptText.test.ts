import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import * as CashRounding from "../../src/CashRounding.ts";
import * as Model from "../../src/Model.ts";
import { CAD } from "../../src/money/currencies/CAD.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Ecommerce from "../../src/presets/Ecommerce.ts";
import * as RestaurantPos from "../../src/presets/RestaurantPos.ts";
import * as ReceiptText from "../../src/ReceiptText.ts";
import * as Spec from "../../src/Spec.ts";
import * as Tax from "../../src/Tax.ts";
import * as Tender from "../../src/Tender.ts";
import * as Count from "../../src/units/Count.ts";

const makeUsd = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const makeCad = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(CAD, amount, 2));

const usTax = Tax.table(
  [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.0825)])],
  "standard",
);

const buildEcommerce = () => {
  const state = Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "line-1",
        sku: "TEE",
        name: "Organic Cotton Tee",
        quantity: Count.each(2),
        unitPrice: makeUsd(2499n),
        modifiers: [],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "line-2",
        sku: "MUG",
        name: "Ceramic Mug",
        quantity: Count.each(1),
        unitPrice: makeUsd(1200n),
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

  const receipt = Effect.runSync(
    Ecommerce.checkout(state, {
      taxTable: usTax,
      discounts: [
        Spec.DiscountPercentSpec.make({
          id: "welcome",
          label: "Welcome 10%",
          percent: 10,
          allocate: true,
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
    }),
  );

  const giftAmount = makeUsd(500n);
  const cardAmount = Effect.runSync(Money.subtract(receipt.totals.grandTotal, giftAmount));

  const settlement = Effect.runSync(
    Ecommerce.settle(receipt, [
      Tender.GiftCard.make({ id: "gift-1", amount: giftAmount, code: "GIFT-100" }),
      Tender.Card.make({ id: "card-1", amount: cardAmount, reference: "AUTH-42" }),
    ]),
  );

  return { receipt, settlement };
};

const buildRestaurant = () => {
  const state = Model.PricingState.make({
    currency: CAD,
    lines: [
      Model.LineItem.make({
        id: "seat-1-burger",
        name: "Cheeseburger",
        quantity: Count.each(1),
        unitPrice: makeCad(1850n),
        modifiers: [
          Model.Modifier.make({
            id: "mod-cheese",
            name: "Aged cheddar",
            unitPrice: makeCad(200n),
            quantity: Count.each(1),
          }),
          Model.Modifier.make({
            id: "mod-bacon",
            name: "Smoked bacon",
            unitPrice: makeCad(250n),
            quantity: Count.each(1),
          }),
        ],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "seat-1-wine",
        name: "House red wine",
        quantity: Count.each(1),
        unitPrice: makeCad(1400n),
        modifiers: [],
        taxCategory: "standard",
      }),
      Model.LineItem.make({
        id: "shared-fries",
        name: "Truffle fries",
        quantity: Count.each(1),
        unitPrice: makeCad(950n),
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

  const receipt = Effect.runSync(
    RestaurantPos.checkout(state, {
      taxTable: Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("hst", "HST", 0.13)])],
        "standard",
      ),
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
      serviceChargeDiscountable: false,
      tipPercent: 18,
      tipBase: "post-tax",
      rounding: [CashRounding.rule("cash", makeCad(5n))],
      tender: "cash",
    }),
  );

  const cardAmount = makeCad(3000n);
  const cashAmount = Effect.runSync(Money.subtract(receipt.totals.grandTotal, cardAmount));

  const settlement = Effect.runSync(
    RestaurantPos.settle(receipt, [
      Tender.Card.make({ id: "card-1", amount: cardAmount, reference: "AUTH-2201" }),
      Tender.Cash.make({ id: "cash-1", amount: cashAmount }),
    ]),
  );

  return { receipt, settlement };
};

const widths = [32, 42, 48];

const assertWidth = (lines: ReadonlyArray<string>, width: number): void => {
  expect(lines.length).toBeGreaterThan(0);
  expect(Array.every(lines, (line) => line.length <= width)).toBe(true);
};

describe("ReceiptText", () => {
  it("renders e-commerce receipts within 32, 42, and 48 columns", () => {
    const { receipt, settlement } = buildEcommerce();

    for (const width of widths) {
      assertWidth(
        ReceiptText.render(
          receipt,
          {
            width,
            headerLines: ["ACME Supply", "Order #1001"],
            footerLines: ["Thanks for shopping"],
          },
          settlement,
        ),
        width,
      );
    }
  });

  it("renders restaurant POS receipts within 32, 42, and 48 columns", () => {
    const { receipt, settlement } = buildRestaurant();

    for (const width of widths) {
      assertWidth(
        ReceiptText.render(
          receipt,
          {
            width,
            headerLines: ["Bistro Receipt", "Table 4"],
            footerLines: ["Thank you"],
          },
          settlement,
        ),
        width,
      );
    }
  });

  it("defaults to 42 columns and is deterministic", () => {
    const { receipt, settlement } = buildEcommerce();
    const first = ReceiptText.render(receipt, undefined, settlement);
    const second = ReceiptText.render(receipt, { width: 42 }, settlement);

    expect(first).toEqual(second);
    expect(first).toEqual(ReceiptText.render(receipt, undefined, settlement));
    expect(Array.every(first, (line) => line.length <= 42)).toBe(true);
  });

  it("applies locale formatting, header and footer lines, and long-line wrapping", () => {
    const { receipt, settlement } = buildEcommerce();

    const lines = ReceiptText.render(
      receipt,
      {
        width: 32,
        locale: "de-DE",
        headerLines: ["SEHR LANGER LADENNAME FUER THERMALDRUCK", "12345 Berlin"],
        footerLines: ["Vielen Dank fuer Ihren Einkauf!", Str.repeat("A", 120)],
      },
      settlement,
    );

    assertWidth(lines, 32);
    expect(lines[0]).toBe("SEHR LANGER LADENNAME FUER");
    expect(Array.some(lines, (line) => Str.includes(line, "\u00a0"))).toBe(true);
    expect(lines.at(-1)).toBe(Str.repeat("A", 24));
  });

  it.effect("renders external tender labels and references", () =>
    Effect.gen(function* () {
      const { receipt } = buildEcommerce();
      const externalAmount = makeUsd(3000n);
      const remaining = yield* Money.subtract(receipt.totals.grandTotal, externalAmount);

      const settlement = yield* Ecommerce.settle(receipt, [
        Tender.External.make({
          id: "external-qr",
          method: "lanka-qr",
          amount: externalAmount,
          label: "Lanka QR",
          reference: "QR-42",
        }),
        Tender.External.make({
          id: "external-upi",
          method: "upi",
          amount: remaining,
        }),
      ]);

      const lines = ReceiptText.render(receipt, { width: 42 }, settlement);
      const rendered = Array.join(lines, "\n");

      assertWidth(lines, 42);
      expect(rendered).toContain("Lanka QR QR-42");
      expect(rendered).toContain("upi");
    }),
  );

  it("snapshots an e-commerce receipt", () => {
    const { receipt, settlement } = buildEcommerce();

    const lines = ReceiptText.render(
      receipt,
      {
        width: 42,
        locale: "en-US",
        headerLines: ["ACME Supply", "Order #1001"],
        footerLines: ["Thanks for shopping"],
      },
      settlement,
    );

    expect(lines).toMatchInlineSnapshot(`
      [
        "ACME Supply",
        "Order #1001",
        "==========================================",
        "Organic Cotton Tee         2 each @ $24.99",
        "Ceramic Mug                1 each @ $12.00",
        "Welcome 10%                         -$5.00",
        "Welcome 10%                         -$1.20",
        "Standard shipping                    $5.95",
        "Sales tax                            $3.71",
        "Sales tax                            $0.89",
        "Sales tax                            $0.49",
        "------------------------------------------",
        "Gross                               $61.98",
        "Discounts                           -$6.20",
        "Fees                                 $5.95",
        "Tax                                  $5.09",
        "Total                               $66.82",
        "------------------------------------------",
        "Gift card GIFT-100                   $5.00",
        "Card AUTH-42                        $61.82",
        "Paid                                $66.82",
        "Change                               $0.00",
        "Balance                              $0.00",
        "==========================================",
        "Thanks for shopping",
      ]
    `);
  });

  it("snapshots a restaurant POS receipt", () => {
    const { receipt, settlement } = buildRestaurant();

    const lines = ReceiptText.render(
      receipt,
      {
        width: 42,
        locale: "en-US",
        headerLines: ["Bistro Receipt", "Table 4"],
        footerLines: ["Thank you"],
      },
      settlement,
    );

    expect(lines).toMatchInlineSnapshot(`
      [
        "Bistro Receipt",
        "Table 4",
        "==========================================",
        "Cheeseburger             1 each @ CA$18.50",
        "  + Aged cheddar          1 each @ CA$2.00",
        "  + Smoked bacon          1 each @ CA$2.50",
        "House red wine           1 each @ CA$14.00",
        "Truffle fries             1 each @ CA$9.50",
        "Happy hour wine                   -CA$2.80",
        "Service charge                     CA$4.37",
        "HST                                CA$2.99",
        "HST                                CA$1.46",
        "HST                                CA$1.24",
        "HST                                CA$0.57",
        "Tip                                CA$9.78",
        "Rounding                          -CA$0.01",
        "------------------------------------------",
        "Gross                             CA$46.50",
        "Discounts                         -CA$2.80",
        "Fees                               CA$4.37",
        "Tax                                CA$6.26",
        "Rounding                          -CA$0.01",
        "Tip                                CA$9.78",
        "Total                             CA$64.10",
        "------------------------------------------",
        "Card AUTH-2201                    CA$30.00",
        "Cash                              CA$34.10",
        "Paid                              CA$64.10",
        "Change                             CA$0.00",
        "Balance                            CA$0.00",
        "==========================================",
        "Thank you",
      ]
    `);
  });
});
