# Roadmap

## Milestone 0 — Workspace & Test Harness
- [x] Configure Vitest (`@effect/vitest` or Vitest + `effect/Arbitrary`) in the root catalog and workspace.
- [x] Establish package template (`sideEffects: false`, granular ESM `exports`, strict `tsconfig.json` project references).
- [x] Verify tree-shaking and all lint/typecheck/format gates on a minimal scaffold.

## Milestone 1 — `@recipt/money` (Effect v4 Dinero.js Port)
- [x] `Currency<C>` model + tree-shakeable ISO-4217 currency modules (`@recipt/money/currencies/*`).
- [x] `Money<C>` value object (`Equal`, `Hash`, `Pipeable`, `Inspectable`, `Order`, `Combiner`, `Schema`).
- [x] Exact arithmetic (`add`, `subtract`, `multiply`, `negate`, `abs`), scale ops (`normalizeScale`, `transformScale`, `trimScale`), `BigDecimal.RoundingMode` integration.
- [x] Penny-exact `allocate` with configurable remainder policies (`first`, `last`, `largest-remainder`, `highest-value`).
- [x] FX `convert` and formatting (`toDecimal`, `toUnits`, `toSnapshot`).
- [x] Full `effect/Arbitrary` property test suite for algebraic, allocation, and serialization invariants.

## Milestone 2 — `@recipt/units` (Commerce Quantities & Exact Rates)
- [x] `Quantity<U>` backed by `effect/Rational` (exact arithmetic, `Equal`, `Hash`, `Pipeable`, `Schema`).
- [x] Commerce unit modules: `Count`, `Mass`, `Volume`, `Length`, `Duration`, and `Unit.custom`.
- [x] `Rate<Num, Den>` with `per` and `at` combinators bridging `Money` and `Quantity` (e.g., `$4.99/lb` at `1.35 lb`, FX rates, hourly rates).
- [x] `effect/Arbitrary` property tests for dimensional conversion and rate round-trip invariants.

## Milestone 3 — `@recipt/core` (Pricing Equations, Rules & Receipts)
- [x] Immutable `Schema.Class` domain models: `LineItem`, `Modifier`, `Adjustment`, `TaxLine`, `Fee`, `Tip`, `Tender`, `PricingState`, `ReceiptSnapshot`.
- [x] `PricingRule<Ctx, E, R>` and pipeline combinators: `sequence`, `when`, `forLines`, `bestOf`, `exclusive`, `cap`, `allocate`.
- [x] Serializable rule specs (`DiscountSpec`, `ConditionSpec`, `TaxRuleSpec`) compiled via `Rule.fromSpec`.
- [x] Tax engine primitives: tax-exclusive, tax-inclusive, compound taxes, tax-inclusive discounts, pluggable `TaxResolver` (`Context.Service`).
- [x] Ambient policies via `Context.Reference` (`RoundingPolicy`, `AllocationRemainderPolicy`) and external ports (`PriceBook`, `FxProvider`).
- [x] `effect/Arbitrary` property tests for conservation of money, pro-rata allocation, `bestOf` optimality, and idempotency.

## Milestone 4 — POS Lifecycles, Presets & Formal Verification
- [x] `@recipt/core` hospitality & retail primitives: check splitting (by seat, even $N$-way, custom amount), partial refunds/voids, cash rounding, tip calculation bases.
- [x] `tla-ts` formal state-machine models (`packages/core/formal/*.model.ts`) verifying POS check lifecycle transitions (`Open -> Split -> Tender -> Paid / Voided / Refunded`) and balance conservation.
- [x] `@recipt/presets`: reference `Ecommerce`, `RetailPos`, and `RestaurantPos` pipelines built purely from `@recipt/core`.
- [x] Runnable `examples/` (Shopify-style checkout, weighted grocery POS, restaurant table check with split & tip).

## Milestone 5 — Optional `@recipt/persistence`
- [x] `CheckStore` / `CartStore` / `ReceiptStore` `Context.Service` ports + in-memory test layers.
- [x] Reference `effect/sql` (SQLite/Postgres) and `effect/persistence` (`PersistedCache`) adapters.
- [x] Evaluate `leostera/spock` (`spock trace`) if event-sourced trace conformance is needed.
