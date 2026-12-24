# Roadmap

## Milestone 0 — Workspace & Test Harness
- Configure Vitest (`@effect/vitest` or Vitest + `effect/Arbitrary`) in the root catalog and workspace.
- Establish package template (`sideEffects: false`, granular ESM `exports`, strict `tsconfig.json` project references).
- Verify tree-shaking and all lint/typecheck/format gates on a minimal scaffold.

## Milestone 1 — `@recipt/money` (Effect v4 Dinero.js Port)
- `Currency<C>` model + tree-shakeable ISO-4217 currency modules (`@recipt/money/currencies/*`).
- `Money<C>` value object (`Equal`, `Hash`, `Pipeable`, `Inspectable`, `Order`, `Combiner`, `Schema`).
- Exact arithmetic (`add`, `subtract`, `multiply`, `negate`, `abs`), scale ops (`normalizeScale`, `transformScale`, `trimScale`), `BigDecimal.RoundingMode` integration.
- Penny-exact `allocate` with configurable remainder policies (`first`, `last`, `largest-remainder`, `highest-value`).
- FX `convert` and formatting (`toDecimal`, `toUnits`, `toSnapshot`).
- Full `effect/Arbitrary` property test suite for algebraic, allocation, and serialization invariants.

## Milestone 2 — `@recipt/units` (Commerce Quantities & Exact Rates)
- `Quantity<U>` backed by `effect/Rational` (exact arithmetic, `Equal`, `Hash`, `Pipeable`, `Schema`).
- Commerce unit modules: `Count`, `Mass`, `Volume`, `Length`, `Duration`, and `Unit.custom`.
- `Rate<Num, Den>` with `per` and `at` combinators bridging `Money` and `Quantity` (e.g., `$4.99/lb` at `1.35 lb`, FX rates, hourly rates).
- `effect/Arbitrary` property tests for dimensional conversion and rate round-trip invariants.

## Milestone 3 — `@recipt/core` (Pricing Equations, Rules & Receipts)
- Immutable `Schema.Class` domain models: `LineItem`, `Modifier`, `Adjustment`, `TaxLine`, `Fee`, `Tip`, `Tender`, `PricingState`, `ReceiptSnapshot`.
- `PricingRule<Ctx, E, R>` and pipeline combinators: `sequence`, `when`, `forLines`, `bestOf`, `exclusive`, `cap`, `allocate`.
- Serializable rule specs (`DiscountSpec`, `ConditionSpec`, `TaxRuleSpec`) compiled via `Rule.fromSpec`.
- Tax engine primitives: tax-exclusive, tax-inclusive, compound taxes, tax-inclusive discounts, pluggable `TaxResolver` (`Context.Service`).
- Ambient policies via `Context.Reference` (`RoundingPolicy`, `AllocationRemainderPolicy`) and external ports (`PriceBook`, `FxProvider`).
- `effect/Arbitrary` property tests for conservation of money, pro-rata allocation, `bestOf` optimality, and idempotency.

## Milestone 4 — POS Lifecycles, Presets & Formal Verification
- `@recipt/core` hospitality & retail primitives: check splitting (by seat, even $N$-way, custom amount), partial refunds/voids, cash rounding, tip calculation bases.
- `tla-ts` formal state-machine models (`packages/core/formal/*.model.ts`) verifying POS check lifecycle transitions (`Open -> Split -> Tender -> Paid / Voided / Refunded`) and balance conservation.
- `@recipt/presets`: reference `Ecommerce`, `RetailPos`, and `RestaurantPos` pipelines built purely from `@recipt/core`.
- Runnable `examples/` (Shopify-style checkout, weighted grocery POS, restaurant table check with split & tip).

## Milestone 5 — Optional `@recipt/persistence`
- `CheckStore` / `CartStore` / `ReceiptStore` `Context.Service` ports + in-memory test layers.
- Reference `effect/sql` (SQLite/Postgres) and `effect/persistence` (`PersistedCache`) adapters.
- Evaluate `leostera/spock` (`spock trace`) if event-sourced trace conformance is needed.
