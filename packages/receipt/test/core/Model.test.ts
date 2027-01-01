import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Discount from "../../src/Discount.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Rule from "../../src/Rule.ts";
import * as Tax from "../../src/Tax.ts";
import * as Count from "../../src/units/Count.ts";
import * as Mass from "../../src/units/Mass.ts";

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

  it("round-trips LineItem metadata and opt-out flags", () => {
    const line = Model.LineItem.make({
      id: "line-3",
      name: "Steak",
      quantity: Count.each(1),
      unitPrice: makeMoney(2500n),
      modifiers: [],
      tags: ["gluten-free", "featured"],
      seat: "seat-1",
      course: "entree",
      isDiscountable: false,
      isTaxExempt: true,
    });

    expectRoundTrip(Model.LineItem, line);
  });

  it("matches line metadata with hasTag, inSeat, and inCourse", () => {
    const line = Model.LineItem.make({
      id: "line-4",
      name: "Wine",
      quantity: Count.each(1),
      unitPrice: makeMoney(1500n),
      modifiers: [],
      tags: ["vip", "patio"],
      seat: "seat-2",
      course: "main",
    });

    expect(Rule.hasTag("vip")(line)).toBe(true);
    expect(Rule.hasTag(line, "patio")).toBe(true);
    expect(Rule.hasTag("vegan")(line)).toBe(false);
    expect(Rule.inSeat("seat-2")(line)).toBe(true);
    expect(Rule.inSeat(line, "seat-1")).toBe(false);
    expect(Rule.inCourse("main")(line)).toBe(true);
    expect(Rule.inCourse(line, "dessert")).toBe(false);
  });

  it("does not match omitted metadata in line predicates", () => {
    const line = Model.LineItem.make({
      id: "line-5",
      name: "Water",
      quantity: Count.each(1),
      unitPrice: makeMoney(200n),
      modifiers: [],
    });

    expect(Rule.hasTag("vip")(line)).toBe(false);
    expect(Rule.inSeat("seat-1")(line)).toBe(false);
    expect(Rule.inCourse("main")(line)).toBe(false);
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

describe("line opt-out flags", () => {
  const makeLineWith = (
    id: string,
    unitPrice: bigint,
    fields: {
      readonly isDiscountable?: boolean;
      readonly isTaxExempt?: boolean;
      readonly taxCategory?: string;
    },
  ): Model.LineItem =>
    Model.LineItem.make({
      id,
      name: id,
      quantity: Count.each(1),
      unitPrice: makeMoney(unitPrice),
      modifiers: [],
      ...fields,
    });

  const makeState = (lines: ReadonlyArray<Model.LineItem>): Model.PricingState =>
    Model.PricingState.make({
      currency: USD,
      lines,
      adjustments: [],
      taxLines: [],
      fees: [],
      tips: [],
      rounding: [],
    });

  it.effect("skips non-discountable lines in line and pro-rata order discounts", () =>
    Effect.gen(function* () {
      const state = makeState([
        makeLineWith("line-1", 1000n, {}),
        makeLineWith("line-2", 500n, { isDiscountable: false }),
      ]);

      const linePercent = yield* Discount.linePercent(10, "line-2")(state);
      expect(linePercent.adjustments.length).toBe(0);

      const lineFixed = yield* Discount.lineFixed(makeMoney(100n), "line-2", "Line coupon")(state);

      expect(lineFixed.adjustments.length).toBe(0);

      const fixedPrice = yield* Discount.fixedPrice(
        makeMoney(100n),
        "line-2",
        "Fixed price",
      )(state);

      expect(fixedPrice.adjustments.length).toBe(0);

      const orderPercent = yield* Discount.orderPercent(10)(state);
      expect(orderPercent.adjustments.length).toBe(1);
      expect(orderPercent.adjustments[0]?.amount.amount).toBe(100n);

      const proRata = yield* Discount.proRata(Discount.fixed(makeMoney(300n), "Coupon", "coupon"))(
        state,
      );

      expect(proRata.adjustments.length).toBe(1);
      expect(proRata.adjustments[0]?.lineId).toBe("line-1");
      expect(proRata.adjustments[0]?.amount.amount).toBe(300n);
    }),
  );

  it.effect("skips non-discountable lines in order allocation and volume tiers", () =>
    Effect.gen(function* () {
      const state = makeState([
        makeLineWith("line-1", 1000n, {}),
        makeLineWith("line-2", 500n, { isDiscountable: false }),
      ]);

      const allocated = yield* Rule.allocate(Discount.fixed(makeMoney(100n), "Coupon", "coupon"))(
        state,
      );

      expect(allocated.adjustments.length).toBe(1);
      expect(allocated.adjustments[0]?.lineId).toBe("line-1");
      expect(allocated.adjustments[0]?.amount.amount).toBe(100n);

      const tiered = yield* Discount.tieredVolume([{ minimumQuantity: 1, percent: 10 }])(state);

      expect(tiered.adjustments.length).toBe(1);
      expect(tiered.adjustments[0]?.lineId).toBe("line-1");
      expect(tiered.adjustments[0]?.amount.amount).toBe(100n);
    }),
  );

  it.effect("skips tax-exempt lines when computing tax", () =>
    Effect.gen(function* () {
      const state = makeState([
        makeLineWith("line-1", 10000n, { taxCategory: "standard" }),
        makeLineWith("line-2", 5000n, { taxCategory: "standard", isTaxExempt: true }),
      ]);

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)])],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(table), state);

      expect(result.taxLines.length).toBe(1);
      expect(result.taxLines[0]?.id).toBe("line-1:sales-tax");
      expect(result.taxLines[0]?.base.amount).toBe(10000n);
      expect(result.taxLines[0]?.amount.amount).toBe(1000n);
      expect((yield* Ledger.tax(result)).amount).toBe(1000n);
    }),
  );

  it.effect("keeps non-discountable lines out of order discount tax allocation", () =>
    Effect.gen(function* () {
      const state = Model.PricingState.make({
        currency: USD,
        lines: [
          makeLineWith("line-1", 1000n, { taxCategory: "standard" }),
          makeLineWith("line-2", 1000n, {
            taxCategory: "standard",
            isDiscountable: false,
          }),
        ],
        adjustments: [
          Model.Adjustment.make({
            id: "adj-1",
            label: "Order coupon",
            amount: makeMoney(200n),
          }),
        ],
        taxLines: [],
        fees: [],
        tips: [],
        rounding: [],
      });

      const table = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)])],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(table), state);

      expect(result.taxLines.length).toBe(2);
      expect(result.taxLines[0]?.base.amount).toBe(800n);
      expect(result.taxLines[1]?.base.amount).toBe(1000n);
      expect((yield* Ledger.tax(result)).amount).toBe(180n);
    }),
  );
});
