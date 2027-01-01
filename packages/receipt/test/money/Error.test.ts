import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Predicate from "effect/Predicate";
import * as MoneyError from "../../src/money/Error.ts";

describe("money errors", () => {
  it("tags each error through Schema.TaggedError", () => {
    const mismatch = MoneyError.CurrencyMismatchError.make({
      expected: "USD",
      actual: "EUR",
    });

    const scale = MoneyError.InvalidScaleError.make({ scale: -1 });
    const ratios = MoneyError.InvalidRatiosError.make({ ratios: [1, 0] });
    const division = MoneyError.DivisionByZeroError.make({ dividend: 100n });
    const amount = MoneyError.InvalidAmountError.make({ amount: "1.5" });
    expect(Predicate.isTagged(mismatch, "CurrencyMismatchError")).toBe(true);
    expect(mismatch.expected).toBe("USD");
    expect(mismatch.actual).toBe("EUR");
    expect(Predicate.isTagged(scale, "InvalidScaleError")).toBe(true);
    expect(scale.scale).toBe(-1);
    expect(Predicate.isTagged(ratios, "InvalidRatiosError")).toBe(true);
    expect(ratios.ratios).toEqual([1, 0]);
    expect(Predicate.isTagged(division, "DivisionByZeroError")).toBe(true);
    expect(division.dividend).toBe(100n);
    expect(Predicate.isTagged(amount, "InvalidAmountError")).toBe(true);
    expect(amount.amount).toBe("1.5");
  });
});
