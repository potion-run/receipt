// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact FX rates
import type { RemainderStrategy } from "@recipt/money/Allocate";
import type { Currency } from "@recipt/money/Currency";
import type { Money } from "@recipt/money/Money";
import * as Context from "effect/Context";
import type { Effect } from "effect/Effect";
import type { Option } from "effect/Option";
import type { Rational } from "effect/Rational";
import * as Schema from "effect/Schema";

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
>()("@recipt/core/Service/PriceBook") {}

export class TaxResolver extends Context.Service<
  TaxResolver,
  {
    readonly resolve: (category: Option<string>) => Effect<ReadonlyArray<TaxRate>>;
  }
>()("@recipt/core/Service/TaxResolver") {}

export class FxProvider extends Context.Service<
  FxProvider,
  {
    readonly rate: (from: Currency, to: Currency) => Effect<Option<Rational>>;
  }
>()("@recipt/core/Service/FxProvider") {}

export const AllocationRemainderPolicy: Context.Reference<RemainderStrategy> =
  Context.Reference<RemainderStrategy>("@recipt/core/Service/AllocationRemainderPolicy", {
    defaultValue: () => "highest-value",
  });
