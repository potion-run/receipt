# recipt

Composable, Effect v4-native pricing and commerce equations for e-commerce and Point of Sale. Exact `bigint` money, exact rational quantities and rates, immutable typed pricing rules, explainable receipts, and optional storage adapters.

## Packages

| Package                    | README                                                    | What it provides                                                                                                                                                          |
| -------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@recipt/money`            | [packages/money/README.md](packages/money/README.md)      | Effect-native `Money<C>`, bundled currency modules, explicit rounding, penny-exact allocation, FX conversion, and locale-aware formatting                                  |
| `@recipt/units`            | [packages/units/README.md](packages/units/README.md)      | Dimensioned `Quantity` (`Count`, `Mass`, `Volume`, `Length`, `Duration`) and exact `Rate` (`per` / `at`) backed by `effect/Rational`                                      |
| `@recipt/core`             | [packages/core/README.md](packages/core/README.md)        | Pricing models, composable rules and pipelines, discounts, tax, fees, shipping, promotions, splits, refunds, exchanges, tenders, tips, shifts, accounting, receipt rendering |
| `@recipt/presets`          | [packages/presets/README.md](packages/presets/README.md)  | `Ecommerce`, `RetailPos`, and `RestaurantPos` pipelines composed solely from `@recipt/core`                                                                               |
| `@recipt/persistence`      | [packages/persistence/README.md](packages/persistence/README.md) | Optional `CheckStore` and `ReceiptStore` ports with memory and SQL layers, plus a persisted `CachedPriceBook`                                                             |

## Quick start

```ts
import * as Ecommerce from "@recipt/presets/Ecommerce";
import * as Model from "@recipt/core/Model";
import * as Tax from "@recipt/core/Tax";
import * as Count from "@recipt/units/Count";
import * as Money from "@recipt/money/Money";
import { USD } from "@recipt/money/currencies/USD";
import * as Effect from "effect/Effect";

const program = Effect.gen(function* () {
  const unitPrice = yield* Money.fromMinorUnits(USD, 2500n);

  const state = Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "tee",
        name: "Organic cotton tee",
        quantity: Count.each(2),
        unitPrice,
        modifiers: [],
        taxCategory: "standard",
      }),
    ],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

  const taxTable = Tax.table(
    [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.0825)])],
    "standard",
  );

  const receipt = yield* Ecommerce.checkout(state, { taxTable });

  return receipt.totals.grandTotal;
});

const total = await Effect.runPromise(program);
```

Runnable full flows live in [`examples/ecommerce-checkout/src/main.ts`](examples/ecommerce-checkout/src/main.ts) and [`examples/restaurant-pos/src/main.ts`](examples/restaurant-pos/src/main.ts).

## Documentation

- [VISION.md](VISION.md) — core principles and boundaries
- [docs/research.md](docs/research.md) — prior art, design decisions, verification strategy, and DB boundary patterns
- [ROADMAP.md](ROADMAP.md) — milestones

## Gates

```sh
pnpm build && pnpm format:check && pnpm typecheck && pnpm lint && pnpm integrity && pnpm test
```

`pnpm vendor:agent-sources` mirrors the reference sources under `.agent_sources/`.
