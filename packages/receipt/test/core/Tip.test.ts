import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Tip from "../../src/Tip.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const makeState = (): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "line-1",
        name: "Dinner",
        quantity: Count.each(1),
        unitPrice: makeMoney(1000n),
        modifiers: [],
      }),
    ],
    adjustments: [
      Model.Adjustment.make({
        id: "adj-1",
        label: "Discount",
        amount: makeMoney(100n),
      }),
    ],
    taxLines: [
      Model.TaxLine.make({
        id: "tax-1",
        name: "Sales tax",
        rate: 0.07,
        base: makeMoney(900n),
        amount: makeMoney(70n),
        included: false,
      }),
    ],
    fees: [
      Model.FeeLine.make({
        id: "fee-1",
        name: "Service fee",
        amount: makeMoney(100n),
        isTaxable: false,
        isDiscountable: false,
      }),
    ],
    tips: [],
    rounding: [],
  });

describe("Tip helpers", () => {
  it("computes pre-tax and post-tax suggestion bases", () => {
    const state = makeState();

    expect(Effect.runSync(Tip.preTaxBase(state)).amount).toBe(1000n);
    expect(Effect.runSync(Tip.postTaxBase(state)).amount).toBe(1070n);
    expect(Effect.runSync(Tip.suggestPreTax(state, 20)).amount).toBe(200n);
    expect(Effect.runSync(Tip.suggestPostTax(state, 20)).amount).toBe(214n);
  });

  it("adds a post-tax non-taxable percent tip after tax", () => {
    const result = Effect.runSync(Tip.postTaxPercent(20)(makeState()));

    expect(result.tips.length).toBe(1);
    expect(result.tips[0].amount.amount).toBe(214n);
    expect(result.taxLines[0].amount.amount).toBe(70n);

    const totals = Effect.runSync(Ledger.totals(result));

    expect(totals.tax.amount).toBe(70n);
    expect(totals.tip.amount).toBe(214n);
    expect(totals.grandTotal.amount).toBe(1284n);
  });

  it("defaults percent tips to pre-tax and supports explicit selection", () => {
    const state = makeState();
    const defaultTip = Effect.runSync(Tip.percent(20)(state));
    const postTaxTip = Effect.runSync(Tip.percent(20, "post-tax")(state));

    expect(defaultTip.tips[0].amount.amount).toBe(200n);
    expect(postTaxTip.tips[0].amount.amount).toBe(214n);
  });

  it("adds fixed tips and ignores non-positive amounts", () => {
    const state = makeState();
    const fixed = Effect.runSync(Tip.fixed(makeMoney(500n), "tip-fixed")(state));
    const zero = Effect.runSync(Tip.fixed(makeMoney(0n), "tip-zero")(state));

    expect(fixed.tips[0].amount.amount).toBe(500n);
    expect(fixed.tips[0].id).toBe("tip-fixed");
    expect(zero.tips.length).toBe(0);
  });
});
