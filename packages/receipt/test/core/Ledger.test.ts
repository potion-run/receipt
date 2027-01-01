// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import assert from "node:assert/strict";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Error from "../../src/Error.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Count from "../../src/units/Count.ts";
import * as Mass from "../../src/units/Mass.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const makeState = () =>
  Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "line-1",
        sku: "SKU-1",
        name: "Coffee",
        quantity: Count.each(2),
        unitPrice: makeMoney(450n),
        modifiers: [
          Model.Modifier.make({
            id: "mod-1",
            name: "Extra shot",
            unitPrice: makeMoney(50n),
            quantity: Count.each(2),
          }),
        ],
        taxCategory: "food",
      }),
      Model.LineItem.make({
        id: "line-2",
        name: "Coffee beans",
        quantity: Mass.lb("1.4"),
        unitPrice: makeMoney(499n),
        modifiers: [],
        taxCategory: "food",
      }),
    ],
    adjustments: [
      Model.Adjustment.make({
        id: "adj-1",
        label: "Coupon",
        amount: makeMoney(150n),
        lineId: "line-1",
      }),
    ],
    taxLines: [
      Model.TaxLine.make({
        id: "tax-1",
        name: "Sales tax",
        rate: 0.0825,
        base: makeMoney(850n),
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
        isDiscountable: true,
      }),
    ],
    tips: [
      Model.TipLine.make({
        id: "tip-1",
        amount: makeMoney(200n),
      }),
    ],
    rounding: [
      Model.RoundingLine.make({
        id: "round-1",
        amount: makeMoney(-11n),
      }),
    ],
  });

const makeSnapshot = () => {
  const state = makeState();
  const totals = Effect.runSync(Ledger.totals(state));

  return Model.ReceiptSnapshot.make({
    currency: state.currency,
    lines: state.lines,
    adjustments: state.adjustments,
    taxLines: state.taxLines,
    fees: state.fees,
    tips: state.tips,
    rounding: state.rounding,
    totals,
  });
};

describe("Ledger totals", () => {
  it.effect("computes gross from quantity, unit price, and modifiers", () =>
    Effect.gen(function* () {
      const state = makeState();
      const gross = yield* Ledger.gross(state);

      expect(gross.amount).toBe(1699n);
      expect(gross.scale).toBe(2);

      const lineGross = yield* Ledger.lineGross(state.lines[0]);

      expect(lineGross.amount).toBe(1000n);
    }),
  );

  it.effect("computes gross, discounts, fees, tax, rounding, tip, and grandTotal", () =>
    Effect.gen(function* () {
      const result = yield* Ledger.totals(makeState());

      expect(result.gross.amount).toBe(1699n);
      expect(result.discounts.amount).toBe(150n);
      expect(result.fees.amount).toBe(100n);
      expect(result.tax.amount).toBe(70n);
      expect(result.rounding.amount).toBe(-11n);
      expect(result.tip.amount).toBe(200n);
      expect(result.grandTotal.amount).toBe(1908n);
      expect(
        result.gross.amount -
          result.discounts.amount +
          result.fees.amount +
          result.tax.amount +
          result.rounding.amount +
          result.tip.amount,
      ).toBe(result.grandTotal.amount);
    }),
  );

  it.effect("exposes individual total calculators and grandTotal", () =>
    Effect.gen(function* () {
      const state = makeState();

      expect((yield* Ledger.discounts(state)).amount).toBe(150n);
      expect((yield* Ledger.fees(state)).amount).toBe(100n);
      expect((yield* Ledger.tax(state)).amount).toBe(70n);
      expect((yield* Ledger.rounding(state)).amount).toBe(-11n);
      expect((yield* Ledger.tip(state)).amount).toBe(200n);
      expect((yield* Ledger.grandTotal(state)).amount).toBe(1908n);
    }),
  );

  it.effect("returns zero totals for an empty state", () =>
    Effect.gen(function* () {
      const state = Model.PricingState.make({
        currency: USD,
        lines: [],
        adjustments: [],
        taxLines: [],
        fees: [],
        tips: [],
        rounding: [],
      });

      const result = yield* Ledger.totals(state);

      expect(result.gross.amount).toBe(0n);
      expect(result.discounts.amount).toBe(0n);
      expect(result.fees.amount).toBe(0n);
      expect(result.tax.amount).toBe(0n);
      expect(result.rounding.amount).toBe(0n);
      expect(result.tip.amount).toBe(0n);
      expect(result.grandTotal.amount).toBe(0n);
    }),
  );

  it.effect("fails with Money CurrencyMismatchError for mixed currencies", () =>
    Effect.gen(function* () {
      const eurLine = Model.LineItem.make({
        id: "line-eur",
        name: "Croissant",
        quantity: Count.each(1),
        unitPrice: yield* Money.make(EUR, 300n, 2),
        modifiers: [],
      });

      const state = Model.PricingState.make({
        currency: USD,
        lines: [eurLine],
        adjustments: [],
        taxLines: [],
        fees: [],
        tips: [],
        rounding: [],
      });

      const error = yield* Effect.flip(Ledger.totals(state));

      expect(Predicate.isTagged(error, "CurrencyMismatchError")).toBe(true);
    }),
  );
});

describe("Ledger balance invariants", () => {
  it("accepts a balanced receipt snapshot", () => {
    const snapshot = makeSnapshot();
    const result = Ledger.assertBalanced(snapshot).pipe(Effect.result, Effect.runSync);

    expect(Result.isSuccess(result)).toBe(true);
  });

  it("rejects a receipt snapshot whose recorded totals disagree", () => {
    const snapshot = makeSnapshot();

    const tampered = Model.ReceiptSnapshot.make({
      currency: snapshot.currency,
      lines: snapshot.lines,
      adjustments: snapshot.adjustments,
      taxLines: snapshot.taxLines,
      fees: snapshot.fees,
      tips: snapshot.tips,
      rounding: snapshot.rounding,
      totals: Model.Totals.make({
        gross: snapshot.totals.gross,
        discounts: snapshot.totals.discounts,
        fees: snapshot.totals.fees,
        tax: snapshot.totals.tax,
        rounding: snapshot.totals.rounding,
        tip: snapshot.totals.tip,
        grandTotal: makeMoney(1909n),
      }),
    });

    const error = Ledger.assertBalanced(tampered).pipe(Effect.flip, Effect.runSync);

    assert(Predicate.isTagged(error, "UnbalancedLedgerError"));
    expect(error.component).toBe("grandTotal");
    expect(error.expected.amount).toBe(1908n);
    expect(error.actual.amount).toBe(1909n);
  });

  it("tags pricing errors through Schema.TaggedError", () => {
    const unbalanced = Error.UnbalancedLedgerError.make({
      component: "gross",
      expected: makeMoney(100n),
      actual: makeMoney(90n),
    });

    const invalid = Error.InvalidPricingStateError.make({
      field: "lines",
      reason: "missing",
    });

    expect(Predicate.isTagged(unbalanced, "UnbalancedLedgerError")).toBe(true);
    expect(unbalanced.component).toBe("gross");
    expect(Predicate.isTagged(invalid, "InvalidPricingStateError")).toBe(true);
    expect(invalid.field).toBe("lines");
  });
});
