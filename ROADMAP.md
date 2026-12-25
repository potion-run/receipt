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

## Milestone 6 — Line Metadata, Price Lists, Bundles & Deposits (`@recipt/core`)
- [x] Extend `LineItem` with optional `tags`, `seat`, `course`, `isDiscountable`, and `isTaxExempt` (respecting opt-out flags in `Discount` and `Tax`).
- [x] `PriceList` resolution: customer-group/B2B, channel (`web`, `dine-in`, `delivery`), and `effect/DateTime` time-windowed prices with lowest-price and priority strategies.
- [x] `Bundle` / meal combos: fixed-price bundles allocated pro-rata across component items for mixed tax categories and partial returns.
- [x] `Deposit`: per-unit bottle/container/eco deposits (non-discountable, configurable taxability, refundable).

## Milestone 7 — Explainability, Rule Trace & Receipt Diff (`@recipt/core`)
- [x] Structured `RuleTrace` and `EligibilityResult` capturing applied rules, skipped rules with rejection reasons, and near-miss upsell hints (e.g., `"Add $8.50 more for free shipping"`).
- [x] `Receipt.diff(before, after)` for live cart updates, kitchen chits, and POS audit logs.

## Milestone 8 — Multi-Tender Settlement, Loyalty & Multi-Shipment Shipping (`@recipt/core`)
- [x] `Tender` model (Cash, Card, GiftCard, StoreCredit, LoyaltyPoints) applied post-tax without reducing taxable revenue; multi-tender settlement, exact `changeDue`, and cash rounding scoped only to cash tenders.
- [x] Loyalty point earn/burn equations (`Money` per `Point` via `@recipt/units`) and refund clawback.
- [x] `Shipment` & shipping calculators using `@recipt/units` (`Mass`, volumetric `Length`), free-shipping thresholds, shipping discounts, and mixed fulfillment (shipped + pickup + digital).
- [x] Extend `tla-ts` formal model (`packages/core/formal/check-lifecycle.model.ts`) for multi-tender, gift-card, and cash-rounding invariants.

## Milestone 9 — Global Tax, Presentment FX, Double-Entry Accounting & Hardening
- [x] `@recipt/money/Format`: locale-aware `Intl.NumberFormat` formatting respecting currency exponent/scale and non-decimal bases.
- [x] Tax exemptions (certificates/reasons on `ReceiptSnapshot`), reverse-charge VAT, and tax-inclusive shelf-price locking.
- [x] Presentment vs. settlement FX snapshots in `ReceiptSnapshot` with explicit refund FX policy (original vs. spot rate).
- [x] `Ledger.toJournalEntries`: balanced double-entry accounting projection (`sum(debits) === sum(credits)`).
- [x] Automated tree-shaking verification gate in CI + updated `@recipt/presets` and `examples/`.

## Milestone 10 — Exchanges, POS Shift Reconciliation & Tip Pooling (`@recipt/core`)
- [x] `Exchange`: return items + replacement items in a single equation (`netBalanceDue` / `netRefundDue`), preserving original promo/tax basis, with fixed/percent restocking fees (taxable or non-taxable) and store-credit issuance.
- [x] `ShiftReport` (X-Report / Z-Report): aggregate `ReceiptSnapshot`s, `Settlement`s, `Refund`s, and cash-drawer events (`openingFloat`, `payIn`, `payOut`) into sales, tax, tender, expected-drawer, and over/short variance summaries.
- [x] `TipPool`: penny-exact tip distribution across staff by hours worked (`@recipt/units` `Duration`) and role weights via `Money.allocate`.

## Milestone 11 — Marketplace Splits, Subscriptions & Thermal Receipt Renderer (`@recipt/core`)
- [x] `Marketplace`: multi-vendor payout splits with platform commissions (percent + fixed), pro-rata payment processor fee allocation, marketplace-facilitator tax withholding, and exact vendor payouts.
- [x] `Subscription`: mid-cycle upgrade/downgrade proration using `@recipt/units` (`Duration` + `Rate`), graduated/volume/stairstep metered usage tiers, and credit notes.
- [x] `ReceiptText`: pure width-aligned thermal receipt formatter (32/42/48-column plain text) from `ReceiptSnapshot` + optional `Settlement` using `@recipt/money/Format`.

## Milestone 12 — API Cohesion Audit, Benchmarks & Publishable Build Pipeline (v0.1 Release)
- [x] API cohesion & ergonomics audit across `@recipt/money`, `@recipt/units`, `@recipt/core`, and `@recipt/presets` (consistent `dual` signatures, subpath export parity, updated `examples/`).
- [x] Performance benchmarks (100-line and 1,000-line carts/checks) verifying sub-millisecond evaluation and bounded `Rational` denominator growth.
- [x] Publishable ESM + `.d.ts` build pipeline across all workspace packages with `exports` & tree-shaking verification against built `dist/` artifacts.

## Milestone 13 — Shopify-Style Promo Combination Matrix & Optimal Solver (`@recipt/core`)
- [x] `PromoSolver`: `PromotionClass` (`"product"` | `"order"` | `"shipping"`), symmetric `CombinesWith` compatibility matrix, exclusive groups, redemption/budget caps, and optimal compatible subset solver (canonical precedence `product -> order -> shipping`, deterministic tie-breaking, full `RuleTrace` output).
- [x] Wire `PromoSolver` into `@recipt/presets` (`Ecommerce`) and verify optimality, pairwise compatibility, and order-independence via `effect/Arbitrary`.

## Milestone 14 — v0.1 Release Hardening, Cross-Module Lifecycle Tests, Docs & CI
- [x] End-to-end cross-module integration test suites (full Restaurant POS shift lifecycle through Z-report & double-entry journal; full cross-border Shopify checkout through FX, promo solver, exchange, marketplace split & receipt text).
- [x] Concise `README.md` for every package (`packages/*/README.md`) and updated root `README.md` with runnable quick-start and Dinero.js migration guide.
- [x] `.github/workflows/ci.yml` running `build`, `format:check`, `typecheck`, `lint`, `integrity`, `test`, `formal:check`, plus `pnpm pack` external-consumer smoke test.

## Milestone 15 — `@recipt/printer` (Thermal Receipt & Kitchen Printer Engine)
- [x] Composable `Doc` layout AST (inspired by `@effect/printer`: `Text`, `Columns`, `Rule`, `Feed`, `Style`, `Align`, `Barcode`, `QrCode`, `RasterImage`, `Cut`, `CashDrawerPulse`, `Beep`) + mappers from `@recipt/core` (`fromReceipt`, `fromKitchenTicket`, `fromShiftReport`).
- [x] Pure protocol encoders (`Doc -> Uint8Array` / `string`): `EscPos` and `StarPrnt` (ported from MIT `ReceiptPrinterEncoder`), plus `Text` and `Svg` preview renderers.
- [x] `PrinterTransport` (`Context.Service`) with tree-shakeable adapters (`Memory`, `Tcp` port 9100, `WebSerial`, `WebUsb`) and resilient multi-station `Router` (`receipt` / `kitchen` / `bar`) using `Effect.retry` + `Schedule`.

## Milestone 16 — `@potion.run/receipt/barcode/*` & Scannable Printer Rendering
- [x] Pure leaf-domain barcode & QR encoding engine: GTIN check digits, ISO/IEC 18004 QR matrix encoder (ported from `nayuki/QR-Code-generator`), and 1D encoders (`Code128`, `Ean13`, `Ean8`, `UpcA`/`UpcE`, `Code39`, `Itf14` ported from `lindell/JsBarcode`) with ported upstream test suites + `effect/Arbitrary` property tests.
- [x] Real scannable SVG `<path>` rendering in `printer/Svg`, optional Unicode half-block QR preview in `printer/Text`, GTIN check-digit validation in `printer/EncoderSupport`, and `mode: "raster"` fallback in `EscPos` & `StarPrnt`.

## Milestone 17 — Retail & Supply-Chain Barcode Parsing
- [x] Variable-weight & price-embedded retail barcodes (`EAN-13` `02`/`20–29`, `UPC-A` prefix `2`) bridged to `units/Mass` and `money/Money`, plus GS1 commerce projection (`Gs1TradeItem`, tare deduction, `LineItem` construction) in `BarcodeScan` (`docs/plans/milestone-17-retail-barcode-parsing.md`).
- [x] GS1-128 & GS1 Digital Link Application Identifier parser/builder (`(01)` GTIN, `(10)` lot, `(17)` expiry, `(310n)`/`(320n)` weight, `(392n)` price) in `barcode/Gs1`.

## Milestone 18 — Commerce Payment & Fiscal QR Payloads (Planned)
- [ ] EMVCo Merchant-Presented Mode (MPM) TLV builder/parser + CRC-16/CCITT-FALSE, EPC SEPA QR, ZATCA TLV fiscal QR, and compact signed receipt lookup tokens fed directly into `printer/Doc.qrCode` (`docs/plans/milestone-18-payment-fiscal-qr.md`).


