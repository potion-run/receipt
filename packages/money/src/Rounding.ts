import type { RoundingMode as BigDecimalRoundingMode } from "effect/BigDecimal";
import * as Context from "effect/Context";

export type RoundingMode = BigDecimalRoundingMode;

export const RoundingPolicy: Context.Reference<RoundingMode> = Context.Reference<RoundingMode>(
  "@recipt/money/RoundingPolicy",
  {
    defaultValue: (): RoundingMode => "half-even",
  },
);
