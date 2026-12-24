import { USD } from "@recipt/money/currencies/USD";
import * as Money from "@recipt/money/Money";
import * as Effect from "effect/Effect";

export const snapshot = Money.toSnapshot(Effect.runSync(Money.make(USD, 1250n, 2)));
