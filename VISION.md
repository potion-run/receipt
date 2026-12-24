# Vision

`recipt` is a composable, Effect v4-native pricing and commerce equation engine for e-commerce (Shopify-style carts/checkouts) and Point of Sale (retail & restaurant checks).

## Core Principles

1. **Exact math, explicit rounding**: Represent money as `bigint` minor units + currency + scale, keep intermediate equations exact with `effect/Rational`, and round only at explicit boundaries using `effect/BigDecimal` rounding modes.
2. **Dimensional safety**: Prevent mixing currencies, raw numbers, quantities, and unit rates (`Money` per `Mass`/`Volume`/`Duration`/`Count`) at compile time.
3. **Composable equations & pipelines**: Every pricing rule is an immutable, typed `Effect` transformation over `PricingState`. Pure rules and effectful lookups (price books, tax providers, `DateTime`) compose identically.
4. **Explainable receipts**: Rules append structured adjustments, tax lines, and fees rather than mutating totals—guaranteeing conservation of money and auditability for receipts, check splits, and partial refunds.
5. **Storage-agnostic & `Schema`-first**: Core packages never own database tables. Inputs, serializable rule specs, and immutable `ReceiptSnapshot`s are `Schema`-backed; DB/API lookups plug in via `Context.Service`.
6. **Tree-shakeable by construction**: ESM-only, `sideEffects: false`, granular subpath exports, per-currency modules, and zero barrel imports.
