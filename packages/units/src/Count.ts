// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit conversions
import * as Quantity from "./Quantity.ts";

export const each = Quantity.defineUnit("Count", "each", 1n);

export const pack = Quantity.defineUnit("Count", "pack", 12n);

export const dozen = Quantity.defineUnit("Count", "dozen", 12n);

export const packs = pack;

export const dozens = dozen;

export const toEach = (quantity: Quantity.Quantity<"Count">): Quantity.Quantity<"Count"> =>
  Quantity.convert(quantity, each);

export const toPacks = (quantity: Quantity.Quantity<"Count">): Quantity.Quantity<"Count"> =>
  Quantity.convert(quantity, pack);

export const toDozens = (quantity: Quantity.Quantity<"Count">): Quantity.Quantity<"Count"> =>
  Quantity.convert(quantity, dozen);

export const inEach = (quantity: Quantity.Quantity<"Count">) => Quantity.valueIn(quantity, each);

export const inPacks = (quantity: Quantity.Quantity<"Count">) => Quantity.valueIn(quantity, pack);

export const inDozens = (quantity: Quantity.Quantity<"Count">) => Quantity.valueIn(quantity, dozen);
