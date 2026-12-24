// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit conversions
import * as Rational from "effect/Rational";
import * as Quantity from "./Quantity.ts";

export const gram = Quantity.defineUnit("Mass", "g", 1n);

export const kilogram = Quantity.defineUnit("Mass", "kg", 1000n);

export const ounce = Quantity.defineUnit("Mass", "oz", Rational.makeUnsafe(45359237n, 1600000n));

export const pound = Quantity.defineUnit("Mass", "lb", Rational.makeUnsafe(45359237n, 100000n));

export const g = gram;

export const kg = kilogram;

export const oz = ounce;

export const lb = pound;

export const grams = gram;

export const kilograms = kilogram;

export const ounces = ounce;

export const pounds = pound;

export const toGrams = (quantity: Quantity.Quantity<"Mass">): Quantity.Quantity<"Mass"> =>
  Quantity.convert(quantity, gram);

export const toKilograms = (quantity: Quantity.Quantity<"Mass">): Quantity.Quantity<"Mass"> =>
  Quantity.convert(quantity, kilogram);

export const toOunces = (quantity: Quantity.Quantity<"Mass">): Quantity.Quantity<"Mass"> =>
  Quantity.convert(quantity, ounce);

export const toPounds = (quantity: Quantity.Quantity<"Mass">): Quantity.Quantity<"Mass"> =>
  Quantity.convert(quantity, pound);

export const inGrams = (quantity: Quantity.Quantity<"Mass">) => Quantity.valueIn(quantity, gram);

export const inKilograms = (quantity: Quantity.Quantity<"Mass">) =>
  Quantity.valueIn(quantity, kilogram);

export const inOunces = (quantity: Quantity.Quantity<"Mass">) => Quantity.valueIn(quantity, ounce);

export const inPounds = (quantity: Quantity.Quantity<"Mass">) => Quantity.valueIn(quantity, pound);
