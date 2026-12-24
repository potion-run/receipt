import { EUR } from "@recipt/money/currencies/EUR";
import { USD } from "@recipt/money/currencies/USD";
import * as Money from "@recipt/money/Money";
import * as Count from "@recipt/units/Count";
import * as Mass from "@recipt/units/Mass";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as Model from "../src/Model.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const makeModifier = () =>
  Model.Modifier.make({
    id: "mod-1",
    name: "Extra shot",
    unitPrice: makeMoney(50n),
    quantity: Count.each(2),
  });

const makeLineItem = () =>
  Model.LineItem.make({
    id: "line-1",
    sku: "SKU-1",
    name: "Coffee",
    quantity: Count.each(2),
    unitPrice: makeMoney(450n),
    modifiers: [makeModifier()],
    taxCategory: "food",
  });

const makeAdjustment = () =>
  Model.Adjustment.make({
    id: "adj-1",
    label: "Coupon",
    amount: makeMoney(150n),
    lineId: "line-1",
  });

const makeTaxLine = () =>
  Model.TaxLine.make({
    id: "tax-1",
    name: "Sales tax",
    rate: 0.0825,
    base: makeMoney(850n),
    amount: makeMoney(70n),
    included: false,
  });

const makeFeeLine = () =>
  Model.FeeLine.make({
    id: "fee-1",
    name: "Service fee",
    amount: makeMoney(100n),
    isTaxable: false,
    isDiscountable: true,
  });

const makeTipLine = () =>
  Model.TipLine.make({
    id: "tip-1",
    amount: makeMoney(200n),
  });

const makeRoundingLine = () =>
  Model.RoundingLine.make({
    id: "round-1",
    amount: makeMoney(-11n),
  });

const makePricingState = () =>
  Model.PricingState.make({
    currency: USD,
    lines: [makeLineItem()],
    adjustments: [makeAdjustment()],
    taxLines: [makeTaxLine()],
    fees: [makeFeeLine()],
    tips: [makeTipLine()],
    rounding: [makeRoundingLine()],
  });

const makeTotals = () =>
  Model.Totals.make({
    gross: makeMoney(1000n),
    discounts: makeMoney(150n),
    fees: makeMoney(100n),
    tax: makeMoney(70n),
    rounding: makeMoney(-11n),
    tip: makeMoney(200n),
    grandTotal: makeMoney(1209n),
  });

const makeReceiptSnapshot = () =>
  Model.ReceiptSnapshot.make({
    currency: USD,
    lines: [makeLineItem()],
    adjustments: [makeAdjustment()],
    taxLines: [makeTaxLine()],
    fees: [makeFeeLine()],
    tips: [makeTipLine()],
    rounding: [makeRoundingLine()],
    totals: makeTotals(),
  });

const expectRoundTrip = <A, E>(schema: Schema.Codec<A, E, never, never>, value: A): void => {
  const encoded = Effect.runSync(Schema.encodeEffect(schema)(value));
  const decoded = Effect.runSync(Schema.decodeEffect(schema)(encoded));

  expect(Equal.equals(decoded, value)).toBe(true);
};

describe("core model schemas", () => {
  it("round-trips Modifier through Schema", () => {
    expectRoundTrip(Model.Modifier, makeModifier());
  });

  it("round-trips LineItem through Schema", () => {
    expectRoundTrip(Model.LineItem, makeLineItem());
  });

  it("round-trips LineItem with omitted optional fields", () => {
    const line = Model.LineItem.make({
      id: "line-2",
      name: "Tea",
      quantity: Mass.lb("1.5"),
      unitPrice: makeMoney(425n),
      modifiers: [],
    });

    expectRoundTrip(Model.LineItem, line);
  });

  it("round-trips Adjustment through Schema", () => {
    expectRoundTrip(Model.Adjustment, makeAdjustment());
  });

  it("round-trips Adjustment without a line target", () => {
    const adjustment = Model.Adjustment.make({
      id: "adj-2",
      label: "Order discount",
      amount: makeMoney(50n),
    });

    expectRoundTrip(Model.Adjustment, adjustment);
  });

  it("round-trips TaxLine through Schema", () => {
    expectRoundTrip(Model.TaxLine, makeTaxLine());
  });

  it("round-trips FeeLine through Schema", () => {
    expectRoundTrip(Model.FeeLine, makeFeeLine());
  });

  it("round-trips TipLine through Schema", () => {
    expectRoundTrip(Model.TipLine, makeTipLine());
  });

  it("round-trips RoundingLine through Schema", () => {
    expectRoundTrip(Model.RoundingLine, makeRoundingLine());
  });

  it("round-trips PricingState through Schema", () => {
    expectRoundTrip(Model.PricingState, makePricingState());
  });

  it("round-trips Totals through Schema", () => {
    expectRoundTrip(Model.Totals, makeTotals());
  });

  it("round-trips ReceiptSnapshot through Schema", () => {
    expectRoundTrip(Model.ReceiptSnapshot, makeReceiptSnapshot());
  });

  it("preserves non-decimal currency values in schemas", () => {
    const eur = Model.PricingState.make({
      currency: EUR,
      lines: [],
      adjustments: [],
      taxLines: [],
      fees: [],
      tips: [],
      rounding: [],
    });

    expectRoundTrip(Model.PricingState, eur);
  });
});
