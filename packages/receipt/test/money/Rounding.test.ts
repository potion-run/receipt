import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as BigDecimal from "effect/BigDecimal";
import * as Context from "effect/Context";
import * as Rounding from "../../src/money/Rounding.ts";

describe("Rounding", () => {
  it("defaults the rounding policy to half-even", () => {
    const mode = Context.get(Context.empty(), Rounding.RoundingPolicy);
    expect(mode).toBe("half-even");

    const rounded = BigDecimal.round(BigDecimal.fromStringUnsafe("2.5"), {
      scale: 0,
      mode,
    });

    expect(BigDecimal.format(rounded)).toBe("2");
  });

  it("allows overriding the rounding policy in context", () => {
    const policy = Context.make(Rounding.RoundingPolicy, "half-ceil");
    expect(Context.get(policy, Rounding.RoundingPolicy)).toBe("half-ceil");
  });
});
