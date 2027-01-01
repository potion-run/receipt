// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import assert from "node:assert/strict";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Discount from "../../src/Discount.ts";
import * as Fee from "../../src/Fee.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (currency: Currency<string>, amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, 2));

const makeState = (): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "line-1",
        name: "Coffee",
        quantity: Count.each(1),
        unitPrice: makeMoney(USD, 1000n),
        modifiers: [],
      }),
    ],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

describe("Fee rules", () => {
  it.effect("adds a fixed fee with taxability and discountability flags", () =>
    Effect.gen(function* () {
      const result = yield* Fee.fixed(
        makeMoney(USD, 250n),
        "Service fee",
        true,
        false,
        "fee-1",
      )(makeState());

      expect(result.fees.length).toBe(1);
      expect(result.fees[0].id).toBe("fee-1");
      expect(result.fees[0].name).toBe("Service fee");
      expect(result.fees[0].amount.amount).toBe(250n);
      expect(result.fees[0].isTaxable).toBe(true);
      expect(result.fees[0].isDiscountable).toBe(false);
      expect((yield* Ledger.fees(result)).amount).toBe(250n);
    }),
  );

  it.effect("adds a percent fee on the discounted subtotal", () =>
    Effect.gen(function* () {
      const discounted = yield* Discount.orderPercent(10, "Sale", "sale")(makeState());
      const result = yield* Fee.percent(15, "Gratuity", false, true, "fee-p")(discounted);

      expect(result.fees.length).toBe(1);
      expect(result.fees[0].amount.amount).toBe(135n);
      expect(result.fees[0].isTaxable).toBe(false);
      expect(result.fees[0].isDiscountable).toBe(true);
    }),
  );

  it.effect("supports service charge helpers with taxable defaults", () =>
    Effect.gen(function* () {
      const result = yield* Fee.serviceCharge(10)(makeState());

      expect(result.fees.length).toBe(1);
      expect(result.fees[0].name).toBe("Service charge");
      expect(result.fees[0].amount.amount).toBe(100n);
      expect(result.fees[0].isTaxable).toBe(true);
      expect(result.fees[0].isDiscountable).toBe(false);
    }),
  );

  it("rejects fees in a mismatched currency", () => {
    const error = Fee.fixed(makeMoney(EUR, 100n))(makeState()).pipe(Effect.flip, Effect.runSync);

    assert(Predicate.isTagged(error, "CurrencyMismatchError"));
    expect(error.expected).toBe("USD");
    expect(error.actual).toBe("EUR");
  });
});
