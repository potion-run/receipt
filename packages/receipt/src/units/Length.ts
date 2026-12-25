// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit conversions
import * as Rational from "effect/Rational";
import * as Quantity from "./Quantity.ts";

export const millimeter = Quantity.defineUnit("Length", "mm", Rational.makeUnsafe(1n, 1000n));

export const centimeter = Quantity.defineUnit("Length", "cm", Rational.makeUnsafe(1n, 100n));

export const meter = Quantity.defineUnit("Length", "m", 1n);

export const inch = Quantity.defineUnit("Length", "in", Rational.makeUnsafe(127n, 5000n));

export const foot = Quantity.defineUnit("Length", "ft", Rational.makeUnsafe(381n, 1250n));

export const mm = millimeter;

export const cm = centimeter;

export const m = meter;

export const ft = foot;

export const inches = inch;

export const feet = foot;

export const millimeters = millimeter;

export const centimeters = centimeter;

export const meters = meter;

export const toMillimeters = (quantity: Quantity.Quantity<"Length">): Quantity.Quantity<"Length"> =>
  Quantity.convert(quantity, millimeter);

export const toCentimeters = (quantity: Quantity.Quantity<"Length">): Quantity.Quantity<"Length"> =>
  Quantity.convert(quantity, centimeter);

export const toMeters = (quantity: Quantity.Quantity<"Length">): Quantity.Quantity<"Length"> =>
  Quantity.convert(quantity, meter);

export const toInches = (quantity: Quantity.Quantity<"Length">): Quantity.Quantity<"Length"> =>
  Quantity.convert(quantity, inch);

export const toFeet = (quantity: Quantity.Quantity<"Length">): Quantity.Quantity<"Length"> =>
  Quantity.convert(quantity, foot);

export const inMillimeters = (quantity: Quantity.Quantity<"Length">) =>
  Quantity.valueIn(quantity, millimeter);

export const inCentimeters = (quantity: Quantity.Quantity<"Length">) =>
  Quantity.valueIn(quantity, centimeter);

export const inMeters = (quantity: Quantity.Quantity<"Length">) =>
  Quantity.valueIn(quantity, meter);

export const inInches = (quantity: Quantity.Quantity<"Length">) => Quantity.valueIn(quantity, inch);

export const inFeet = (quantity: Quantity.Quantity<"Length">) => Quantity.valueIn(quantity, foot);
