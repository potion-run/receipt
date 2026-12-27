# Plan: Pluggable POS Primitives — Extensible Tenders, Quantity Refunds, Cash-Aware Shifts & TaxResolver Presets (Milestone 19)

Handover plan for `pi` subagents. Focus: close the real-world retail POS gaps discovered while building `@pos` on top of `@potion.run/receipt` so multi-country POS apps never have to fork commerce math, hack custom payment rails into `Tender.Card`, or bypass `Refund` / `ShiftReport` / `Accounting` / `TaxResolver`.

## 1. Architecture & Domain Boundaries (`oxlint.config.ts`)

Respect the existing unidirectional dependency DAG without weakening any lint rules:

- **Leaf domain (`packages/receipt/src/money/`)** — may only import `effect/*` and sibling `money/*`:
  - **`src/money/currencies/Registry.ts`**: Runtime lookup (`byCode`, `fromCode`, `allCurrencies`, `supportedCodes`, `CurrencyCode`, `isSupportedCode`, `CurrencyFromCode` Schema codec) across all ISO-4217 currencies exported by `src/money/currencies/index.ts`, kept in its own subpath (and **never** re-exported from `money/index.ts` or `money/currencies/index.ts` to avoid import cycles and keep single-currency imports like `@potion.run/receipt/money/currencies/LKR` 100% tree-shakeable).
- **Core domain (`packages/receipt/src/`)** — pure & storage-agnostic:
  - **`src/Tender.ts`**: Add `External` tender class for pluggable payment rails (QR schemes, wallets, bank transfers, 3rd-party terminals), plus shared exhaustive helpers (`kind`, `label`, `isCash`) so downstream modules never duplicate or drift on tender branching.
  - **`src/Refund.ts`**: Add quantity-based partial line refunds (`byQuantities`), `remainingQuantities` helper for POS return UIs, cumulative `priorRefunds` validation, `payoutKind` on `Refund`, `quantity` on `RefundLine`, and `string | RefundOptions` overloads on `full`/`lines`/`line`/`partial`.
  - **`src/ShiftReport.ts`**: Fix `cashRefunded` to only deduct cash refunds (respecting `refund.payoutKind`), expose `nonCashRefunded`, and support extensible tender keys in `TenderTotal` via `Tender.kind` so `External` tenders are grouped by `method` instead of falling through to `"loyalty-points"`.
  - **`src/Accounting.ts`**: Update `tenderAccount` to use exhaustive `Match.tagsExhaustive` with optional `externalReceivable` / `externalAccounts` on `AccountMap` (preventing `Tender.External` from silently posting to `loyaltyLiability`), and honor `refund.payoutKind` in `refundDrafts` when `options.refundAccount` / `options.refundTender` are omitted.
  - **`src/Service.ts` & `src/Tax.ts`**: Enrich `TaxResolver.resolve` with optional `TaxContext` (line, jurisdiction, region, customer tax ID, date), pass base `context` for taxable fees as well as line items, coalesce `context?.asOf ?? options?.asOf`, and add `Tax.layerFromTable`, `Tax.layerFromFn`, and `Tax.fromResolverWith`.
- **Presets (`packages/receipt/src/presets/`)** — built solely from core:
  - **`src/presets/RetailPos.ts`**: Support `TaxResolver`-backed checkout alongside static `taxTable` via clean overloads on `pipeline`, `checkout`, `checkoutWithTrace`, and `checkoutWithSettlement` (keeping `R = never` when `taxTable` is provided and `R = TaxResolver` when omitted, plus `*WithResolver` aliases for discoverability) and support `taxOptions` on both paths.
- **Printer (`packages/receipt/src/printer/`)**:
  - **`src/printer/Doc.ts`** (and **`src/ReceiptText.ts`**): Delegate tender formatting to `Tender.label`, fix `tenderKindLabel` for external methods in `fromShiftReport` (and render `Non-cash refunded` when non-zero), and add `Doc.fromRefund` for refund / credit-note slips.

## 2. Hard Constraints (Enforced by CI / Linter)

- **No comments** in `packages/**` and `examples/**` (`recipt/no-comments`); only `/*#__PURE__*/` and `SAFETY:` are permitted.
- **Subpath imports only** from `effect/*` in `packages/*/src/**` (never `import ... from "effect"`).
- **Effect v4 idioms**: `Context.Service` / `Context.Reference`, `Layer`, `Schema.Class` / `Schema.TaggedClass` / `Schema.TaggedError`, `Effect.fn`, `Option`, `Match.tagsExhaustive`, `Order.String` (never `localeCompare` — `effect/noLocaleCompare`), generic `Array<T>` / `ReadonlyArray<T>`.
- **Strict TypeScript & anti-slop**: `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `erasableSyntaxOnly`. No `null`, `throw`, `any`, `instanceof`, runtime `typeof`, non-null `!`, or conditional spreads (`...(cond ? { a } : {})` is banned by `anti-slop/no-conditional-spread`; use ternary with explicit `make(...)` calls or helper objects for `Schema.optionalKey` fields).
- **Complexity <= 15** per function.
- **Backwards compatibility**: Existing callers passing static `taxTable`, closed `Tender` constructors, `Refund.full`/`lines`/`line`/`partial` with positional arguments, `Accounting.toJournalEntries`, or `ShiftReport.summarize` must continue to compile and pass without breaking changes.
- **Tree-shakeable**: Add an explicit `./money/currencies/Registry` entry to both `exports` and `publishConfig.exports` in `packages/receipt/package.json` (in addition to the existing `./money/currencies/*` wildcard) for IDE autocomplete and direct `verify:pack` validation.

## 3. Execution Waves

```text
Wave 1 (parallel, independent foundations)
  ├── Packet A: Currency registry lookup (src/money/currencies/Registry.ts, src/money/Error.ts)
  ├── Packet B: Extensible Tender.External + shared exhaustive helpers (src/Tender.ts)
  └── Packet E: Context-aware TaxResolver + RetailPos resolver checkout (src/Service.ts, src/Tax.ts, src/presets/RetailPos.ts)

Wave 2 (after Packet B)
  ├── Packet C: Quantity-based cumulative refunds, remainingQuantities & payoutKind (src/Refund.ts)
  └── Packet D: Cash-aware & extensible ShiftReport + Accounting (src/ShiftReport.ts, src/Accounting.ts) — depends on Packet B & Packet C

Wave 3 (after Wave 2)
  └── Packet F: Doc.fromRefund + External tender rendering in Doc.ts & ReceiptText.ts
```

---

## 4. Detailed Workstreams

### Packet A — Currency Registry Lookup

**Why:** `@potion.run/receipt/money/currencies/*` ships 160+ ISO-4217 currencies, but multi-currency POS apps storing `organizations.currency = "USD" | "LKR" | "EUR"` in a database have no way to hydrate a `Currency` from a code string without manually building a lookup map.

**Files:**
- `packages/receipt/src/money/currencies/Registry.ts` (new)
- `packages/receipt/src/money/Error.ts` (add branded `UnknownCurrencyError`)
- `packages/receipt/package.json` (add explicit `./money/currencies/Registry` to `exports` and `publishConfig.exports`)
- `packages/receipt/test/money/Registry.test.ts` (new)

**Specification:**
1. In `packages/receipt/src/money/Error.ts`, add:
   ```ts
   export class UnknownCurrencyError extends Schema.TaggedError<
     UnknownCurrencyError,
     { readonly brand: unique symbol }
   >()("UnknownCurrencyError", {
     code: Schema.String,
   }) {}
   ```
2. In `packages/receipt/src/money/currencies/Registry.ts`, import `* as Currencies from "./index.ts"` (never re-export `Registry.ts` from `currencies/index.ts` or `money/index.ts` to prevent cycles and preserve single-currency tree-shaking).
3. Build a frozen `Readonly<Record<string, Currency.Currency<string>>>` index and look up via `Record.get` (`effect/Record`, returning `Option.Option<Currency.Currency<string>>` directly without pulling in `effect/HashMap`).
4. Export:
   - `export type CurrencyCode = keyof typeof Currencies;`
   - `isSupportedCode(code: string): code is CurrencyCode` — checks normalized (trimmed, uppercased) code.
   - `byCode(code: string): Option.Option<Currency.Currency<string>>` — trims and uppercases `code` via `Str.trim` / `Str.toUpperCase` before lookup; returns `Option.none()` for unknown/empty codes.
   - `fromCode(code: string): Effect.Effect<Currency.Currency<string>, UnknownCurrencyError>` — fails with `UnknownCurrencyError.make({ code })` when unknown.
   - `allCurrencies: ReadonlyArray<Currency.Currency<string>>` — sorted by `code` using `Order.mapInput(Order.String, (currency) => currency.code)` (never `localeCompare`).
   - `supportedCodes: ReadonlyArray<CurrencyCode>` — sorted 3-letter ISO-4217 codes using `Order.String`.
   - `CurrencyFromCode` — `Schema.Codec` decoding a currency code string (`"USD"`, `" lkr "`) into `Currency.Currency<string>` and encoding back to `currency.code`, so DB/API schemas can hydrate `Currency` directly.
5. Verify `Currency.Schema` and `CurrencyFromCode` round-trip cleanly with any currency returned by `byCode`.

**Acceptance criteria:**
- `byCode("lkr")`, `byCode(" USD ")`, `byCode("JPY")` return `Option.some(LKR | USD | JPY)` with exact `base` and `exponent`.
- `fromCode("ZZZ")` fails with `UnknownCurrencyError`.
- `Schema.decodeUnknownSync(Registry.CurrencyFromCode)("lkr")` returns `LKR`, and `Schema.encodeSync(Registry.CurrencyFromCode)(LKR)` returns `"LKR"`.
- Existing single-currency imports remain tree-shakeable (`pnpm verify:pack` passes).

---

### Packet B — Extensible `Tender.External` & Exhaustive Helpers

**Why:** `Tender.Tender` is currently a closed union (`Cash | Card | GiftCard | StoreCredit | LoyaltyPoints`), forcing POS apps to overload `Tender.Card` with string-prefixed `reference` hacks for regional QR schemes (`lanka-qr`, `upi`, `pix`, `promptpay`), mobile wallets, bank transfers, and third-party terminals. Meanwhile, `ShiftReport`, `Accounting`, `Doc`, and `ReceiptText` all duplicate closed `if (Predicate.isTagged(...))` chains that silently fall through on new variants.

**Files:**
- `packages/receipt/src/Tender.ts`
- `packages/receipt/test/core/TenderLoyalty.property.test.ts` (extend existing suite)

**Specification:**
1. Add `ExternalTenderCategory` and `External` in `packages/receipt/src/Tender.ts`:
   ```ts
   export const ExternalTenderCategory = Schema.Literals([
     "card",
     "qr",
     "wallet",
     "bank-transfer",
     "voucher",
     "other",
   ]);

   export type ExternalTenderCategory = typeof ExternalTenderCategory.Type;

   export class External extends Schema.TaggedClass<
     External,
     { readonly brand: unique symbol }
   >()("External", {
     id: Schema.String,
     method: Schema.String,
     amount: Money.Schema,
     category: Schema.optionalKey(ExternalTenderCategory),
     provider: Schema.optionalKey(Schema.String),
     label: Schema.optionalKey(Schema.String),
     reference: Schema.optionalKey(Schema.String),
     metadata: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
   }) {}
   ```
2. Add `External` to the `Tender` union:
   `export const Tender = Schema.Union([Cash, Card, GiftCard, StoreCredit, LoyaltyPoints, External]);`
3. Export shared, exhaustive helpers from `packages/receipt/src/Tender.ts` using `Match.tagsExhaustive`:
   - `isCash(tender: Tender): tender is Cash` — `Predicate.isTagged(tender, "Cash")`.
   - `kind(tender: Tender): string` — maps `"Cash" -> "cash"`, `"Card" -> "card"`, `"GiftCard" -> "gift-card"`, `"StoreCredit" -> "store-credit"`, `"LoyaltyPoints" -> "loyalty-points"`, `"External" -> tender.method`.
   - `label(tender: Tender): string` — maps each built-in tender to its display label (matching existing `Doc.ts` / `ReceiptText.ts` output) and `"External"` to `tender.reference === undefined ? base : `${base} ${tender.reference}`` where `base = tender.label ?? tender.method`.
4. In `Tender.settle`:
   - Validate `External.method` is non-empty after `Str.trim` (fail with `InvalidPricingStateError` if blank).
   - Validate `External.amount` is non-negative and currency-compatible (via existing `normalizeTender`).
   - Confirm `External` is treated as non-cash (`!isCash(tender)`), so cash rounding rules only apply to the cash portion of a split settlement.

**Acceptance criteria:**
- Split settlement combining `Cash` + `External` (e.g., `method: "pix"`, `category: "qr"`) applies cash rounding only to the cash portion and computes exact `changeDue` / `balanceDue`.
- Blank `External.method` (`""`, `"   "`) fails `Tender.settle` with `InvalidPricingStateError`.
- `Schema.encodeSync` / `Schema.decodeUnknownSync` round-trips `External` with and without optional fields.
- Property test (`effect/Arbitrary`): arbitrary mixed settlements including `External` satisfy `amountPaid + balanceDue === grandTotal + cashRoundingDelta + changeDue`.

---

### Packet C — Quantity-Based Cumulative Refunds, `remainingQuantities` & `payoutKind`

**Why:** Retail POS returns are typically quantity-based (e.g., returning 2 of 5 units or 250g of 1kg) and can span multiple partial refunds against the same receipt. Additionally, `Refund` currently has no `payoutKind` field, making it impossible for `ShiftReport` and `Accounting` to distinguish cash refunds from card/QR refunds.

**Files:**
- `packages/receipt/src/Refund.ts`
- `packages/receipt/test/core/SplitRefund.property.test.ts` (extend existing suite)

**Specification:**
1. Extend `RefundLine` and `Refund` in `packages/receipt/src/Refund.ts`:
   - On `RefundLine`: add `quantity: Schema.optionalKey(Quantity.Schema)` (exact refunded quantity when known).
   - On `Refund`: add `payoutKind: Schema.optionalKey(Schema.String)` (e.g., `"cash"`, `"card"`, `"lanka-qr"`, `"store-credit"`; omitted defaults to cash-compatible behavior for legacy callers).
2. Add `RefundLineQuantity`, `RefundLineQuantityInput`, and `RefundOptions`:
   ```ts
   export class RefundLineQuantity extends Schema.Class<
     RefundLineQuantity,
     { readonly brand: unique symbol }
   >("RefundLineQuantity")({
     lineId: Schema.String,
     quantity: Quantity.Schema,
   }) {}

   export interface RefundLineQuantityInput {
     readonly lineId: string;
     readonly quantity: Quantity.Quantity<string>;
   }

   export interface RefundOptions {
     readonly id?: string;
     readonly strategy?: RemainderStrategy;
     readonly priorRefunds?: ReadonlyArray<Refund>;
     readonly payoutKind?: string;
   }
   ```
3. Implement `remainingQuantities(state: Split.CheckState, priorRefunds?: ReadonlyArray<Refund>): Effect.Effect<ReadonlyArray<RefundLineQuantity>, RefundError>`:
   - Computes the exact remaining returnable `Quantity` per line in `state.lines` (expressed in each original line's `unit`), using the same `Quantity.toBase` and `priorRefunds` validation logic as `byQuantities`, so POS return UIs can display remaining returnable quantities without duplicating math.
4. Implement `byQuantities(state: Split.CheckState, requests: ReadonlyArray<RefundLineQuantityInput>, options?: RefundOptions): Effect.Effect<Refund, RefundError>`:
   - Fail with `InvalidPricingStateError` if `requests` is empty, contains unknown `lineId`, duplicate `lineId`, non-positive `quantity`, non-positive original line quantity (`!Rational.isPositive(originalBase)`), or mismatched `quantity.dimension` vs the original `LineItem.quantity.dimension`.
   - Convert both original and requested quantities via `Quantity.toBase(...)` (so `500 g` against `1 kg` works seamlessly).
   - Compute already-refunded quantity and already-refunded amounts per `lineId` from `options?.priorRefunds ?? []`:
     - If a prior `RefundLine` has `quantity`, validate matching dimension and sum its base quantity and component amounts.
     - If a prior `RefundLine` has `quantity === undefined` and equals the full line accounting amount, treat the line as fully refunded; if it has a non-zero partial amount without `quantity`, fail with `InvalidPricingStateError` (cannot safely mix untyped dollar-partial refunds with quantity refunds on the same line without risking over-refunding).
   - Fail with `InvalidPricingStateError` if `priorQty + requestedQty > originalQty`.
   - Exact proration without rounding drift:
     - When `priorQty + requestedQty === originalQty` (final remaining quantity of the line), compute each component (`gross`, `discounts`, `fees`, `tax`, `rounding`, `tip`, `amount`) as `fullLineAccounting - sum(priorRefundLineComponents)` so the sum of all partial refunds equals the exact full line accounting to the last minor unit.
     - Otherwise, compute `fraction = Rational.divideUnsafe(requestedBase, originalBase)` directly (handling 100%-discounted / zero-net lines cleanly without dividing by `accounting.amount`), scale each component by `fraction`, and compute `amount = gross - discounts + fees + tax + rounding + tip` (reconciling any 1-minor-unit rounding delta against `gross` if needed to preserve the invariant).
   - Construct `RefundLine` with `quantity` set to the requested quantity and `Refund` with `payoutKind` omitted when `options?.payoutKind === undefined` (respecting `exactOptionalPropertyTypes` and `anti-slop/no-conditional-spread`).
5. Support `payoutKind` on `full`, `lines`, `line`, and `partial` without breaking existing positional callers:
   - Accept `idOrOptions?: string | RefundOptions` (matching `Tax.rule` and `Exchange.evaluateExchange` conventions) alongside the existing `(state, ..., id?, strategy?)` signatures, plus export `withPayoutKind(refund: Refund, payoutKind: string): Refund` for pipeable use.

**Acceptance criteria:**
- Returning 1 + 1 + 1 of a 3-unit line (even with an odd cart discount or tax) sums to the **exact** `Refund.full` amount with zero penny drift.
- Returning `250 g` of a `1 kg` mass-priced line works via `Quantity.toBase`, `remainingQuantities` reports `750 g` (or `0.75 kg`), and returning another `800 g` fails with `InvalidPricingStateError`.
- Returning part of a 100%-discounted (zero-net) line succeeds cleanly without dividing by zero.
- Over-refunding quantity, duplicate `lineId`s, mismatched dimensions (`Count` vs `Mass`), or mixing quantity refunds on a line that already has a partial amount-only refund fails with `InvalidPricingStateError`.
- Property test (`effect/Arbitrary`): partitioning any line's quantity into `k` positive chunks and calling `byQuantities` sequentially with `priorRefunds` always sums to the exact `Refund.line` amount and tax.

---

### Packet D — Cash-Aware & Extensible `ShiftReport` & `Accounting`

**Depends on:** Packet B (`Tender.External`, `Tender.kind`), Packet C (`Refund.payoutKind`).

**Why:**
1. `ShiftReport.ts:338` currently sets `const cashRefunded = refundTotal;`, which wrongly deducts card/QR/store-credit refunds from `expectedCashDrawer`.
2. `ShiftReport.ts:186-204` and `Accounting.ts:135-153` both have closed `if/else` chains that fall through to `"loyalty-points"` / `loyaltyLiability` for any new tender tag, so `Tender.External` would be misclassified as loyalty points.

**Files:**
- `packages/receipt/src/ShiftReport.ts`
- `packages/receipt/src/Accounting.ts`
- `packages/receipt/test/core/ShiftReport.property.test.ts` (extend existing suite)
- `packages/receipt/test/core/Accounting.property.test.ts` (extend existing suite)

**Specification:**
1. Update `packages/receipt/src/ShiftReport.ts`:
   - Widen `TenderTotal.kind` from closed `TenderKind` to `Schema.String` (keep `TenderKind` exported for backwards compatibility).
   - Replace local `tenderKind` with `Tender.kind(tender)` so `Tender.External` maps to `tender.method` (e.g., `"lanka-qr"`, `"pix"`, `"upi"`).
   - Preserve the 5 built-in tender kinds (`"cash"`, `"card"`, `"gift-card"`, `"store-credit"`, `"loyalty-points"`) in deterministic order, followed by unique external `method` keys sorted with `Order.String`.
   - Fix `cashRefunded` in `ShiftReport.summarize`:
     - Treat a refund as a cash drawer outflow **only when** `refund.payoutKind === undefined || refund.payoutKind === "cash"`.
     - Add `nonCashRefunded: Money.Schema` on `ShiftSummary` (`refundTotal - cashRefunded`, so `cashRefunded + nonCashRefunded === refundTotal`).
     - Keep `refundTotal` as the sum of **all** refunds.
     - `expectedCashDrawer = openingFloat + payIns - payOuts - cashDrops + cashReceived - cashChange - cashRefunded`.
     - `overShortVariance = countedCash - expectedCashDrawer`.
2. Update `packages/receipt/src/Accounting.ts`:
   - Add optional `externalReceivable?: string` and `externalAccounts?: Readonly<Record<string, string>>` to `AccountMap` (no required fields added — 100% backwards-compatible).
   - Rewrite `tenderAccount` using `Match.value(tender).pipe(Match.tagsExhaustive({ ... }))`:
     - For `External`: look up `accounts.externalAccounts?.[tender.method]` (via `Record.get` when provided), falling back to `accounts.externalReceivable ?? accounts.cardReceivable`.
   - In `refundDrafts`: when `options.refundAccount === undefined && options.refundTender === undefined && refund.payoutKind !== undefined`, resolve the refund payout account from `refund.payoutKind` (`"cash"` -> `accounts.cash`, `"card"` -> `accounts.cardReceivable`, `"gift-card"` -> `accounts.giftCardLiability`, `"store-credit"` -> `accounts.storeCreditLiability ?? accounts.giftCardLiability`, `"loyalty-points"` -> `accounts.loyaltyLiability ?? accounts.giftCardLiability`, otherwise `accounts.externalAccounts?.[refund.payoutKind] ?? accounts.externalReceivable ?? accounts.cardReceivable`). When `refund.payoutKind === undefined`, keep the existing `accounts.cash` default.

**Acceptance criteria:**
- A shift with a `100.00` cash sale, `20.00` change, and a `30.00` **card** refund (`payoutKind: "card"`) reports `refundTotal = 30.00`, `cashRefunded = 0.00`, `nonCashRefunded = 30.00`, and `expectedCashDrawer = openingFloat + 80.00`.
- A shift with a `30.00` **cash** refund (`payoutKind: "cash"`) or legacy refund (`payoutKind: undefined`) reports `cashRefunded = 30.00`, `nonCashRefunded = 0.00`, and `expectedCashDrawer = openingFloat + 50.00`.
- A shift with `Cash` + `External(method: "upi")` + `External(method: "pix")` produces distinct `TenderTotal` entries for `"pix"` and `"upi"` (sorted) and does **not** misclassify them as `"loyalty-points"`.
- `Accounting.toJournalEntries` posts `External` tenders to `externalAccounts[method]` / `externalReceivable` / `cardReceivable` (never `loyaltyLiability`), respects `refund.payoutKind`, and preserves `sum(debits) === sum(credits)`.
- Property tests (`effect/Arbitrary`): `expectedCashDrawer`, `cashRefunded + nonCashRefunded === refundTotal`, and double-entry balance invariants hold across arbitrary combinations of cash/card/external tenders, change, cash/non-cash refunds, and drawer events.

---

### Packet E — Context-Aware `TaxResolver` & Pluggable Tax in `RetailPos`

**Why:** `Service.TaxResolver` only accepts `category: Option<string>`, which isn't enough for jurisdiction/nexus/line-aware tax plugins (US state/county sales tax, India CGST/SGST vs IGST, EU VAT, Avalara, Stripe Tax). Meanwhile, `RetailPos.checkout` requires a static `taxTable`, preventing apps from injecting a pluggable `TaxResolver` layer or passing `TaxRuleOptions`.

**Files:**
- `packages/receipt/src/Service.ts`
- `packages/receipt/src/Tax.ts`
- `packages/receipt/src/presets/RetailPos.ts`
- `packages/receipt/test/core/Tax.test.ts`
- `packages/receipt/test/presets/Presets.test.ts` (extend existing suite)

**Specification:**
1. In `packages/receipt/src/Service.ts`:
   - Add `TaxContext` interface:
     ```ts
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
     ```
   - Update `TaxResolver` service method signature to:
     `readonly resolve: (category: Option<string>, context?: TaxContext) => Effect<ReadonlyArray<TaxRate>>;`
     (100% backwards-compatible with existing `resolve(category)` implementations).
2. In `packages/receipt/src/Tax.ts`:
   - Add `TaxResolverRuleOptions`:
     `export interface TaxResolverRuleOptions extends TaxRuleOptions { readonly context?: Omit<TaxContext, "line">; }`
   - Add `layerFromTable(taxTable: TaxTable): Layer.Layer<TaxResolver>` wrapping `Layer.succeed(TaxResolver, { resolve: (category) => Effect.succeed(ratesFor(taxTable, category)) })`.
   - Add `layerFromFn(resolve: (category: Option.Option<string>, context?: TaxContext) => Effect.Effect<ReadonlyArray<TaxRate>>): Layer.Layer<TaxResolver>` for ergonomic custom resolvers without manual `Layer` + `TaxResolver` boilerplate.
   - Add `fromResolverWith(options?: TaxResolverRuleOptions): PricingRule<never, TaxError, TaxResolver>`:
     - Build `baseContext` from `options?.context` and coalesce `asOf: options?.context?.asOf ?? options?.asOf` (omitting undefined keys for `exactOptionalPropertyTypes`).
     - For each non-exempt line, call `resolver.resolve(Option.fromUndefinedOr(line.taxCategory), lineContext)` where `lineContext` attaches `{ id: line.id, name: line.name, ... }` (omitting undefined `sku` / `taxCategory`).
     - For `feeRates`, call `resolver.resolve(Option.none(), baseContext)` so jurisdiction/region-aware resolvers also tax fees accurately.
     - Forward `options` (exemptions, reverse-charge, shelf-price-locked, `asOf`) into `applyTaxRates`.
   - Keep existing `Tax.fromResolver` delegating to `fromResolverWith()`.
3. In `packages/receipt/src/presets/RetailPos.ts`:
   - Add optional `taxOptions?: Tax.TaxRuleOptions` to `RetailPosOptions` and pass it into `Tax.rule(options.taxTable, options.taxOptions)`.
   - Add `RetailPosResolverOptions`: same as `Omit<RetailPosOptions, "taxTable" | "taxOptions">` plus optional `taxOptions?: Tax.TaxResolverRuleOptions`.
   - Overload `pipeline`, `checkout`, `checkoutWithTrace`, and `checkoutWithSettlement` so:
     - When `options` has `taxTable: Tax.TaxTable` -> returns `R = never` (100% backwards-compatible).
     - When `options` is `RetailPosResolverOptions` (no `taxTable`) -> returns `R = TaxResolver`.
   - Also export explicit aliases `pipelineWithResolver`, `checkoutWithResolver`, `checkoutWithTraceWithResolver`, and `checkoutWithSettlementWithResolver` for discoverability.

**Acceptance criteria:**
- A custom `TaxResolver` layer (via `Tax.layerFromFn`) that inspects `context.region` (e.g., intrastate CGST+SGST vs interstate IGST) or `context.line.sku` produces exact `ReceiptSnapshot` tax lines for both line items and taxable fees via `RetailPos.checkout` / `RetailPos.checkoutWithResolver` and `RetailPos.checkoutWithTrace` / `RetailPos.checkoutWithSettlement`.
- `Tax.layerFromTable(table)` produces identical output to `RetailPos.checkout(state, { taxTable: table })`.
- Existing `RetailPos` tests remain green with zero changes and `R = never` is preserved when `taxTable` is supplied.

---

### Packet F — `Doc.fromRefund` & `Tender.External` Rendering

**Depends on:** Packet B, Packet C, Packet D.

**Why:** POS terminals need to print refund / credit-note slips via `@potion.run/receipt/printer/Doc`, and both `Doc.ts` and `ReceiptText.ts` need to display `Tender.External` labels instead of falling through to `"Loyalty points"`.

**Files:**
- `packages/receipt/src/printer/Doc.ts`
- `packages/receipt/src/ReceiptText.ts`
- `packages/receipt/test/printer/Doc.test.ts`
- `packages/receipt/test/core/ReceiptText.test.ts`

**Specification:**
1. Replace duplicated `tenderLabel` helpers in `packages/receipt/src/printer/Doc.ts` and `packages/receipt/src/ReceiptText.ts` with `Tender.label(tender)` from Packet B.
2. Update `tenderKindLabel` in `packages/receipt/src/printer/Doc.ts` (`fromShiftReport`):
   - Map built-in kinds (`"cash"` -> `"Cash"`, `"card"` -> `"Card"`, `"gift-card"` -> `"Gift card"`, `"store-credit"` -> `"Store credit"`, `"loyalty-points"` -> `"Loyalty points"`).
   - For any other string `kind` (external methods like `"lanka-qr"`, `"upi"`, `"pix"`), return `kind` (never fall back to `"Loyalty points"`).
   - In `fromShiftReport`, render `Non-cash refunded` when `!Money.isZero(summary.nonCashRefunded)`.
3. Add `RefundDocOptions` and `fromRefund` in `packages/receipt/src/printer/Doc.ts`:
   ```ts
   export interface RefundDocOptions {
     readonly title?: string;
     readonly locale?: string;
     readonly headerLines?: ReadonlyArray<string>;
     readonly footerLines?: ReadonlyArray<string>;
     readonly originalReceiptNumber?: string;
     readonly reason?: string;
     readonly cutMode?: CutMode;
     readonly openCashDrawer?: boolean;
   }

   export const fromRefund = (
     refund: Refund.Refund,
     originalReceipt?: Model.ReceiptSnapshot,
     options?: RefundDocOptions,
   ): Doc => ...
   ```
   - Renders header lines + centered bold title (`options?.title ?? "REFUND"`), optional original receipt reference & reason, refunded lines (matching `lineId` to `originalReceipt.lines` for item name when provided, plus formatted quantity if `refundLine.quantity` is set), tax/discount/total refunded, payout method (`refund.payoutKind`), optional footer, drawer pulse (only when `options?.openCashDrawer === true`), and optional cut.
4. Ensure `Doc.fromRefund` output encodes cleanly with `EscPos.encode`, `StarPrnt.encode`, `Text.render`, and `Svg.render`.

**Acceptance criteria:**
- `Doc.fromReceipt` and `ReceiptText.render` display `External` tender `label` (or `method`) and `reference`.
- `Doc.fromShiftReport` displays external tender methods accurately and shows `Non-cash refunded` when non-zero.
- `Doc.fromRefund` renders a complete refund slip and encodes cleanly to ESC/POS, StarPRNT, Text, and SVG.

---

## 5. Verification Gate (Run After Each Wave)

```bash
pnpm format:check
pnpm typecheck
pnpm lint
pnpm integrity
pnpm test
pnpm formal:check
pnpm build
pnpm verify:pack
```
