import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type { Effect } from "effect/Effect";
import type { Option } from "effect/Option";
import type { Rational } from "effect/Rational";
import * as Schema from "effect/Schema";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact FX rates
import type { RemainderStrategy } from "./money/Allocate.ts";
import type { Currency } from "./money/Currency.ts";
import type { Money } from "./money/Money.ts";

export class TaxRate extends Schema.Class<TaxRate, { readonly brand: unique symbol }>("TaxRate")({
  id: Schema.String,
  name: Schema.String,
  rate: Schema.Finite,
  included: Schema.Boolean,
  compound: Schema.Boolean,
}) {}

export class PriceBook extends Context.Service<
  PriceBook,
  {
    readonly lookup: (sku: string) => Effect<Option<Money>>;
  }
>()("@potion.run/receipt/Service/PriceBook") {}

export interface TaxContext {
  readonly line?: {
    readonly id: string;
    readonly sku?: string;
    readonly name: string;
    readonly taxCategory?: string;
  };
  readonly jurisdiction?: string;
  readonly region?: string;
  readonly customerTaxId?: string;
  readonly asOf?: DateTime.Utc;
  readonly metadata?: Readonly<Record<string, string>>;
}

export class TaxResolver extends Context.Service<
  TaxResolver,
  {
    readonly resolve: (
      category: Option<string>,
      context?: TaxContext,
    ) => Effect<ReadonlyArray<TaxRate>>;
  }
>()("@potion.run/receipt/Service/TaxResolver") {}

export class FxProvider extends Context.Service<
  FxProvider,
  {
    readonly rate: (from: Currency, to: Currency) => Effect<Option<Rational>>;
  }
>()("@potion.run/receipt/Service/FxProvider") {}

export const AllocationRemainderPolicy: Context.Reference<RemainderStrategy> =
  Context.Reference<RemainderStrategy>("@potion.run/receipt/Service/AllocationRemainderPolicy", {
    defaultValue: () => "highest-value",
  });
