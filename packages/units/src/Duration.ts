// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit conversions
import * as Rational from "effect/Rational";
import * as Quantity from "./Quantity.ts";

export const millisecond = Quantity.defineUnit("Duration", "ms", Rational.makeUnsafe(1n, 1000n));

export const second = Quantity.defineUnit("Duration", "s", 1n);

export const minute = Quantity.defineUnit("Duration", "min", 60n);

export const hour = Quantity.defineUnit("Duration", "h", 3600n);

export const day = Quantity.defineUnit("Duration", "d", 86400n);

export const ms = millisecond;

export const s = second;

export const min = minute;

export const h = hour;

export const d = day;

export const milliseconds = millisecond;

export const seconds = second;

export const minutes = minute;

export const hours = hour;

export const days = day;

export const toMilliseconds = (
  quantity: Quantity.Quantity<"Duration">,
): Quantity.Quantity<"Duration"> => Quantity.convert(quantity, millisecond);

export const toSeconds = (quantity: Quantity.Quantity<"Duration">): Quantity.Quantity<"Duration"> =>
  Quantity.convert(quantity, second);

export const toMinutes = (quantity: Quantity.Quantity<"Duration">): Quantity.Quantity<"Duration"> =>
  Quantity.convert(quantity, minute);

export const toHours = (quantity: Quantity.Quantity<"Duration">): Quantity.Quantity<"Duration"> =>
  Quantity.convert(quantity, hour);

export const toDays = (quantity: Quantity.Quantity<"Duration">): Quantity.Quantity<"Duration"> =>
  Quantity.convert(quantity, day);

export const inMilliseconds = (quantity: Quantity.Quantity<"Duration">) =>
  Quantity.valueIn(quantity, millisecond);

export const inSeconds = (quantity: Quantity.Quantity<"Duration">) =>
  Quantity.valueIn(quantity, second);

export const inMinutes = (quantity: Quantity.Quantity<"Duration">) =>
  Quantity.valueIn(quantity, minute);

export const inHours = (quantity: Quantity.Quantity<"Duration">) =>
  Quantity.valueIn(quantity, hour);

export const inDays = (quantity: Quantity.Quantity<"Duration">) => Quantity.valueIn(quantity, day);
