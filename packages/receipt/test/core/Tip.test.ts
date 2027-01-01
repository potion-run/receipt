import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Effect from "effect/Effect";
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
  it.effect("computes pre-tax and post-tax suggestion bases", () =>
    Effect.gen(function* () {
      const state = makeState();

      expect((yield* Tip.preTaxBase(state)).amount).toBe(1000n);
      expect((yield* Tip.postTaxBase(state)).amount).toBe(1070n);
      expect((yield* Tip.suggestPreTax(state, 20)).amount).toBe(200n);
      expect((yield* Tip.suggestPostTax(state, 20)).amount).toBe(214n);
    }),
  );

  it.effect("adds a post-tax non-taxable percent tip after tax", () =>
    Effect.gen(function* () {
      const result = yield* Tip.postTaxPercent(20)(makeState());

      expect(result.tips.length).toBe(1);
      expect(result.tips[0].amount.amount).toBe(214n);
      expect(result.taxLines[0].amount.amount).toBe(70n);

      const totals = yield* Ledger.totals(result);

      expect(totals.tax.amount).toBe(70n);
      expect(totals.tip.amount).toBe(214n);
      expect(totals.grandTotal.amount).toBe(1284n);
    }),
  );

  it.effect("defaults percent tips to pre-tax and supports explicit selection", () =>
    Effect.gen(function* () {
      const state = makeState();
      const defaultTip = yield* Tip.percent(20)(state);
      const postTaxTip = yield* Tip.percent(20, "post-tax")(state);

      expect(defaultTip.tips[0].amount.amount).toBe(200n);
      expect(postTaxTip.tips[0].amount.amount).toBe(214n);
    }),
  );

  it.effect("adds fixed tips and ignores non-positive amounts", () =>
    Effect.gen(function* () {
      const state = makeState();
      const fixed = yield* Tip.fixed(makeMoney(500n), "tip-fixed")(state);
      const zero = yield* Tip.fixed(makeMoney(0n), "tip-zero")(state);

      expect(fixed.tips[0].amount.amount).toBe(500n);
      expect(fixed.tips[0].id).toBe("tip-fixed");
      expect(zero.tips.length).toBe(0);
    }),
  );
});
