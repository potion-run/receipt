# @potion.run/receipt

Composable, Effect v4-native pricing, commerce equations, and thermal receipt printing for e-commerce and Point of Sale. Exact `bigint` money, exact rational quantities and rates, immutable typed pricing rules, explainable receipts, ESC/POS & StarPRNT encoders, and optional storage adapters.

## Package & Subpaths

Published as a single tree-shakeable package (`@potion.run/receipt` in [`packages/receipt`](packages/receipt/README.md)) modeled after Effect v4:

| Subpath                              | What it provides                                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@potion.run/receipt/<Module>`       | Core pricing models, composable rules and pipelines, discounts, tax, fees, shipping, promotions, splits, refunds, exchanges, tenders, tips, shifts, accounting, receipt rendering, and `BarcodeScan` retail/GS1 commerce decoding |
| `@potion.run/receipt/money/*`        | Effect-native `Money<C>`, bundled currency modules (`money/currencies/*`), explicit rounding, penny-exact allocation, FX conversion, and locale-aware formatting          |
| `@potion.run/receipt/units/*`        | Dimensioned `Quantity` (`Count`, `Mass`, `Volume`, `Length`, `Duration`) and exact `Rate` (`per` / `at`) backed by `effect/Rational`                                      |
| `@potion.run/receipt/barcode/*`      | Pure leaf-domain barcode, QR & GS1 engine: GTIN check digits, CODE128, EAN-13/8, UPC-A/E, CODE39, ITF-14, GS1-128 & Digital Link AIs, ISO/IEC 18004 QR matrices, and SVG/raster/half-block render helpers |
| `@potion.run/receipt/presets/*`      | `Ecommerce`, `RetailPos`, and `RestaurantPos` pipelines composed solely from core                                                                                         |
| `@potion.run/receipt/printer/*`      | Composable receipt `Doc` AST, pure ESC/POS & StarPRNT byte encoders, SVG/text previewers, router, and pluggable transports (`Memory`, `Tcp`, `WebSerial`, `WebUsb`)       |
| `@potion.run/receipt/persistence/*`  | Optional `CheckStore` and `ReceiptStore` ports with memory and SQL layers, plus a persisted `CachedPriceBook`                                                             |

## Quick start

```ts
import * as Model from "@potion.run/receipt/Model";
import * as Tax from "@potion.run/receipt/Tax";
import { USD } from "@potion.run/receipt/money/currencies/USD";
import * as Money from "@potion.run/receipt/money/Money";
import * as Ecommerce from "@potion.run/receipt/presets/Ecommerce";
import * as Count from "@potion.run/receipt/units/Count";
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
pnpm build && pnpm format:check && pnpm typecheck && pnpm lint && pnpm integrity && pnpm test && pnpm verify:pack
```

`pnpm vendor:agent-sources` mirrors the reference sources under `.agent_sources/`.
