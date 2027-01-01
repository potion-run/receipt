import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit arithmetic
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Unit from "../../src/units/Unit.ts";

describe("Unit descriptors", () => {
  it("creates descriptors with dimensions, symbols, and exact factors", () => {
    const widget = Unit.make("Widget", "wdg", Rational.makeUnsafe(3n, 2n));
    const sameWidget = Unit.make("Widget", "wdg", Rational.makeUnsafe(6n, 4n));
    const otherWidget = Unit.make("Other", "wdg", Rational.makeUnsafe(3n, 2n));

    expect(Unit.isUnit(widget)).toBe(true);
    expect(Unit.isUnit({})).toBe(false);
    expect(widget.dimension).toBe("Widget");
    expect(widget.symbol).toBe("wdg");
    expect(Rational.format(widget.factor)).toBe("3/2");
    expect(widget.toString()).toBe("Unit(Widget wdg)");
    expect(Equal.equals(widget, sameWidget)).toBe(true);
    expect(Hash.hash(widget)).toBe(Hash.hash(sameWidget));
    expect(Equal.equals(widget, otherWidget)).toBe(false);
  });

  it("creates custom units with default symbols and factors", () => {
    const named = Unit.custom("Widget");
    const symbolOnly = Unit.custom("Widget", "wid");
    const factorOnly = Unit.custom("Widget", 5n);
    const full = Unit.custom("Mass", "stone", Rational.makeUnsafe(635029318n, 100000n));

    expect(named.symbol).toBe("Widget");
    expect(Rational.format(named.factor)).toBe("1/1");
    expect(symbolOnly.symbol).toBe("wid");
    expect(Rational.format(symbolOnly.factor)).toBe("1/1");
    expect(factorOnly.symbol).toBe("Widget");
    expect(Rational.format(factorOnly.factor)).toBe("5/1");
    expect(full.dimension).toBe("Mass");
    expect(full.symbol).toBe("stone");
    expect(Rational.format(full.factor)).toBe("317514659/50000");
  });

  it("rejects non-positive factors", () => {
    expect(() => Unit.make("Widget", "wdg", 0n)).toThrow(RangeError);
    expect(() => Unit.make("Widget", "wdg", Rational.fromBigInt(-1n))).toThrow(RangeError);
  });

  it.effect("round-trips descriptors through Schema and rejects invalid factors", () =>
    Effect.gen(function* () {
      const unit = Unit.make("Mass", "kg", 1000n);
      const encoded = yield* Schema.encodeEffect(Unit.Schema)(unit);

      expect(encoded).toEqual({
        dimension: "Mass",
        symbol: "kg",
        factor: { numerator: 1000n, denominator: 1n },
      });

      const decoded = yield* Schema.decodeEffect(Unit.Schema)(encoded);

      expect(Unit.isUnit(decoded)).toBe(true);
      expect(Equal.equals(decoded, unit)).toBe(true);

      const invalid = yield* Effect.exit(
        Schema.decodeEffect(Unit.Schema)({
          dimension: "Mass",
          symbol: "kg",
          factor: { numerator: 1000n, denominator: 0n },
        }),
      );

      expect(Predicate.isTagged(invalid, "Failure")).toBe(true);
    }),
  );
});
