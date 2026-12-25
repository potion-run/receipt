import assert from "node:assert/strict";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import { describe, expect, it } from "vitest";
import * as Discount from "../../src/Discount.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const makeLine = (id: string, sku: string, quantity: number, unitPrice: bigint): Model.LineItem =>
  Model.LineItem.make({
    id,
    sku,
    name: id,
    quantity: Count.each(quantity),
    unitPrice: makeMoney(unitPrice),
    modifiers: [],
  });

const makeState = (): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [makeLine("line-1", "COFFEE", 2, 300n), makeLine("line-2", "TEA", 1, 400n)],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

describe("Discount rules", () => {
  it("applies an order percent discount to gross", () => {
    const result = Effect.runSync(Discount.orderPercent(10, "Sale", "sale")(makeState()));

    expect(result.adjustments.length).toBe(1);
    expect(result.adjustments[0].id).toBe("sale");
    expect(result.adjustments[0].label).toBe("Sale");
    expect(result.adjustments[0].lineId).toBeUndefined();
    expect(result.adjustments[0].amount.amount).toBe(100n);
    expect(Effect.runSync(Ledger.discounts(result)).amount).toBe(100n);
  });

  it("applies a line percent discount using exact rational rates", () => {
    const result = Effect.runSync(
      Discount.linePercent(Rational.makeUnsafe(1n, 4n), "line-1", "Quarter", "q")(makeState()),
    );

    expect(result.adjustments.length).toBe(1);
    expect(result.adjustments[0].lineId).toBe("line-1");
    expect(result.adjustments[0].id).toBe("q:line-1");
    expect(result.adjustments[0].amount.amount).toBe(150n);
  });

  it("fails with InvalidPricingStateError when a targeted line is missing", () => {
    const error = Discount.linePercent(
      10,
      "missing",
    )(makeState()).pipe(Effect.flip, Effect.runSync);

    assert(Predicate.isTagged(error, "InvalidPricingStateError"));
    expect(error.field).toBe("lineId");
  });

  it("applies fixed order and line discounts", () => {
    const state = makeState();
    const orderResult = Effect.runSync(Discount.fixed(makeMoney(250n), "Coupon", "coupon")(state));

    const lineResult = Effect.runSync(
      Discount.lineFixed(makeMoney(100n), "line-2", "Tea coupon", "tea")(state),
    );

    expect(orderResult.adjustments[0].amount.amount).toBe(250n);
    expect(orderResult.adjustments[0].lineId).toBeUndefined();
    expect(lineResult.adjustments[0].amount.amount).toBe(100n);
    expect(lineResult.adjustments[0].lineId).toBe("line-2");
    expect(lineResult.adjustments[0].id).toBe("tea:line-2");
  });

  it("overrides a line to a fixed unit price", () => {
    const result = Effect.runSync(
      Discount.fixedPrice(makeMoney(200n), "line-1", "Fixed price", "fp")(makeState()),
    );

    expect(result.adjustments.length).toBe(1);
    expect(result.adjustments[0].lineId).toBe("line-1");
    expect(result.adjustments[0].amount.amount).toBe(200n);

    const unchanged = Effect.runSync(
      Discount.fixedPrice(makeMoney(900n), "line-1", "Fixed price", "fp")(makeState()),
    );

    expect(unchanged.adjustments.length).toBe(0);
  });

  it("discounts the cheapest qualifying units for Buy X Get Y", () => {
    const result = Effect.runSync(Discount.buyXGetY(2, 1, "B2G1", "b2g1")(makeState()));

    expect(result.adjustments.length).toBe(1);
    expect(result.adjustments[0].lineId).toBe("line-1");
    expect(result.adjustments[0].amount.amount).toBe(300n);
    expect(Effect.runSync(Ledger.discounts(result)).amount).toBe(300n);
  });

  it("supports SKU filtering in Buy X Get Y", () => {
    const result = Effect.runSync(
      Discount.buyXGetY(2, 1, "Tea B2G1", "tea-b2g1", "TEA")(makeState()),
    );

    expect(result.adjustments.length).toBe(0);
  });

  it("applies tiered volume discounts per line quantity", () => {
    const tiers = [
      { minimumQuantity: 2, percent: 10 },
      { minimumQuantity: 5, percent: 20 },
    ];

    const result = Effect.runSync(Discount.tieredVolume(tiers, "Volume", "vol")(makeState()));

    expect(result.adjustments.length).toBe(1);
    expect(result.adjustments[0].lineId).toBe("line-1");
    expect(result.adjustments[0].amount.amount).toBe(60n);

    const stateWithFive = Model.PricingState.make({
      currency: USD,
      lines: [makeLine("line-1", "COFFEE", 5, 300n)],
      adjustments: [],
      taxLines: [],
      fees: [],
      tips: [],
      rounding: [],
    });

    const bigger = Effect.runSync(Discount.tieredVolume(tiers, "Volume", "vol")(stateWithFive));

    expect(bigger.adjustments[0].amount.amount).toBe(300n);
  });

  it("allocates order-level discounts pro-rata across lines", () => {
    const rule = Discount.proRata(Discount.fixed(makeMoney(101n), "Coupon", "coupon"));
    const result = Effect.runSync(rule(makeState()));

    expect(result.adjustments.length).toBe(2);
    expect(result.adjustments[0].lineId).toBe("line-1");
    expect(result.adjustments[1].lineId).toBe("line-2");
    expect(result.adjustments[0].amount.amount).toBe(61n);
    expect(result.adjustments[1].amount.amount).toBe(40n);
    expect(Effect.runSync(Ledger.discounts(result)).amount).toBe(101n);
  });

  it("leaves the source state immutable", () => {
    const state = makeState();
    const result = Effect.runSync(Discount.orderPercent(10)(state));

    expect(Equal.equals(result, state)).toBe(false);
    expect(state.adjustments.length).toBe(0);
  });
});
