// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit conversions
import * as Rational from "effect/Rational";
import * as Quantity from "./Quantity.ts";

export const milliliter = Quantity.defineUnit("Volume", "ml", 1n);

export const liter = Quantity.defineUnit("Volume", "l", 1000n);

export const fluidOunce = Quantity.defineUnit(
  "Volume",
  "flOz",
  Rational.makeUnsafe(473176473n, 16000000n),
);

export const ml = milliliter;

export const l = liter;

export const flOz = fluidOunce;

export const milliliters = milliliter;

export const liters = liter;

export const fluidOunces = fluidOunce;

export const toMilliliters = (quantity: Quantity.Quantity<"Volume">): Quantity.Quantity<"Volume"> =>
  Quantity.convert(quantity, milliliter);

export const toLiters = (quantity: Quantity.Quantity<"Volume">): Quantity.Quantity<"Volume"> =>
  Quantity.convert(quantity, liter);

export const toFluidOunces = (quantity: Quantity.Quantity<"Volume">): Quantity.Quantity<"Volume"> =>
  Quantity.convert(quantity, fluidOunce);

export const inMilliliters = (quantity: Quantity.Quantity<"Volume">) =>
  Quantity.valueIn(quantity, milliliter);

export const inLiters = (quantity: Quantity.Quantity<"Volume">) =>
  Quantity.valueIn(quantity, liter);

export const inFluidOunces = (quantity: Quantity.Quantity<"Volume">) =>
  Quantity.valueIn(quantity, fluidOunce);
