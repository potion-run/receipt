# Research & Architecture Decisions

## 1. Commerce & Pricing Engine Prior Art

Standalone, purely functional pricing libraries are rare; pricing logic is usually coupled to monolithic platforms. Key domain semantics drawn from production systems:

- **Medusa v2**: Separates *Pricing* (base/tiered price resolution), *Promotions* (emitting `LineItemAdjustment` records instead of mutating base prices), and *Tax* (tax-inclusive vs. tax-exclusive, including tax-inclusive promotions that reduce tax proportionally).
- **Vendure**: Models promotion conditions and actions as composable typed strategies.
- **Shopify & Hospitality POS**: Highlights the structural split between e-commerce (`Items -> Discounts -> Shipping -> Tax -> Total`) and restaurant POS (nested modifiers/add-ons, seat tags, fractional shared items, taxable vs. non-taxable service charges, strictly post-tax non-taxable tips, split checks with penny-exact remainder assignment, tender-specific cash rounding).
- **Deterministic domain engines**: Zero-I/O pure evaluation for tariff/campaign stacking guarantees reproducible receipts and straightforward testing.

## 2. Dinero.js v2 Port in Effect v4 (`@recipt/money`)

Grounded in `.agent_sources/github.com/dinerojs/dinero.js` (`v2.0.2`) and `.agent_sources/github.com/Effect-TS/effect` (`^4.2.1`):

- **Representation**: `Money<C>` stores `amount: bigint`, `currency: Currency<C>` (`{ code, base, exponent }`, supporting non-decimal currencies like `MGA`/`MRU`), and `scale: number`. Always `bigint`—no floating-point `number` calculator.
- **Effect v4 value-object protocol**: `TypeId = "~recipt/Money"`, `Equal.Equal`, `Hash`, `Inspectable`, `Pipeable`, `Order`, `Combiner`, `Schema`, and `dual` data-first/data-last APIs.
- **Typed errors over throws**: Replace Dinero's `assert(...)` exceptions with `Schema.TaggedError` (`CurrencyMismatchError`, `InvalidRatiosError`, `InvalidScaleError`, `DivisionByZeroError`) and static currency phantom types (`Money<"USD">` vs. `Money<string>`).
- **Rounding**: Reuse `effect/BigDecimal`'s 10 `RoundingMode`s (`ceil`, `floor`, `to-zero`, `from-zero`, `half-ceil`, `half-floor`, `half-to-zero`, `half-from-zero`, `half-even`, `half-odd`).
- **Allocation**: Penny-exact distribution (`allocate`) with configurable remainder policy (`first`, `last`, `largest-remainder`, `highest-value`) so order-level discounts and split checks balance to the minor unit.

## 3. Dimensional Quantities & Exact Rates (`@recipt/units`)

To support weighted produce, volume pricing, hourly services, and FX rates safely without pulling in general physics:

- **Type-level dimensional analysis**: Tag quantities with phantom unit dimensions (`Quantity<Unit>`) so adding incompatible dimensions (`Mass` + `Volume`, `Money<"USD">` + `Rate`) fails at compile time.
- **Derived rate combinators (`per` / `at`)**:
  - `Rate.per(Money<"USD">, Unit.kg(1))` produces `Rate<"USD", "Mass">`.
  - `Rate.at(rate, Unit.g(350))` yields an exact `Money` amount.
  - Same algebra models FX rates (`Rate<"EUR", "USD">`) and time rates (`Rate<"USD", "Duration">`).
- **Exact intermediate arithmetic**: Back `Quantity` and `Rate` with `effect/Rational` (canonical reduced `bigint` fractions) so intermediate multiplications, percentages, and unit conversions never drift; round explicitly at monetary boundaries.
- **Commerce-only dimensions**: `Count` (`each`, `pack`, `dozen`), `Mass` (`g`, `kg`, `oz`, `lb`), `Volume` (`ml`, `l`, `flOz`), `Length` (`mm`, `cm`, `m`, `in`, `ft`), `Duration`, plus `Unit.custom(...)`.

## 4. Composable Pricing Model (`@recipt/core`)

Three composable layers:

1. **Pure Equations**: Pipeable `Money`, `Quantity`, and `Rate` combinators backed by `Rational` until explicit rounding.
2. **Effectful Rules (`PricingRule`)**:
   - `type PricingRule<Ctx, E, R> = (state: PricingState<Ctx>) => Effect.Effect<PricingState<Ctx>, E, R>`.
   - Pure rules (`R = never, E = never`) and effectful rules (DB price lookup, external tax API, `DateTime` window checks) compose in the same pipeline with inferred `E` and `R`.
   - Combinators: `sequence`, `when`, `forLines`, `bestOf` (evaluates immutable snapshots to pick lowest customer total), `exclusive`, `cap`, `allocate`.
   - Supports **both** JSON/`Schema`-serializable rule specs (`Rule.fromSpec`) for merchant-configured DB promos and custom TypeScript rules.
3. **Ambient Policies & External Ports**:
   - `Context.Reference` for defaults (`RoundingPolicy`, `AllocationRemainderPolicy`).
   - `Context.Service` for external lookups (`PriceBook`, `TaxResolver`, `FxProvider`), batchable via `RequestResolver`.

## 5. Database & Persistence Boundary

`@recipt/core` stays 100% pure and storage-agnostic:

1. **Decoding/Encoding**: `Schema` codecs on `Money`, `LineItem`, `ReceiptSnapshot`, and rule specs integrate with `effect/sql`, Drizzle, Prisma, or raw SQL.
2. **Reference Data**: Either hydrate inputs before calling `recipt` (pure) or provide `Context.Service` layers backed by DB queries (effectful, batched with `RequestResolver`).
3. **Open State vs. Finalized State**:
   - **Open carts / POS checks**: Store source-of-truth inputs (items, modifiers, coupon codes, seats, overrides) and re-evaluate deterministically.
   - **Finalized orders / paid receipts**: Persist the immutable `ReceiptSnapshot` (as JSONB or mapped from its flat `lines`, `adjustments`, `taxLines`, `fees` arrays). Never re-run live rules on historical orders.
4. **Transactions**: Because `Pricing.evaluate` returns an `Effect`, it composes directly inside `sql.withTransaction(...)`.

## 6. Verification Strategy: Property Testing & Formal Verification

### 6.1 Property-Based Testing (`effect/Arbitrary`)

Effect v4 ships a native `effect/Arbitrary` module (`Arbitrary.schema`, `Arbitrary.checkEffect`, `Arbitrary.sampleEffect`) with built-in shrinking and zero external `fast-check` dependency. Every package must encode its invariants as property tests:

- **Money**: Additive identity/commutativity/associativity, `add`/`subtract` inverse, `sum(allocate(m, ratios)) === m`, scale normalization equivalence, `Schema` round-trip (`decode(encode(x)) === x`).
- **Units/Rates**: Exact round-trip conversions (`at(per(a, b), b) === a`), unit-conversion invariance.
- **Pricing**: Conservation of money (`gross - discounts + fees + tax + rounding === grandTotal`), pro-rata allocation sum equals order discount, `bestOf(a, b)` total `<= min(total(a), total(b))`, split-check sum equals master check total, idempotency of pure evaluation.

### 6.2 Formal Verification & State Machines: `spock` vs. `tla-ts`

| Dimension | `aidenybai/tla-ts` | `leostera/spock` |
| --- | --- | --- |
| **Mechanism** | Transpiles a restricted TypeScript subset (`let` state + mutating actions + boolean invariants) to TLA+ and runs a TS TLC/TLAPM model checker. | Rust CLI + specification language with Lean-4 mechanized semantics (`TypedTLA`), CPU/GPU state exploration, `spock prove` (inductive invariants), and `spock trace` (JSONL execution-log conformance). |
| **Toolchain Fit** | Native Node/TS (`npx tla`); zero non-JS toolchain. | Requires external Rust binary (`spock-cli`) and separate spec files. |
| **Best Use Case** | Exhaustively model-checking finite state machines (POS check lifecycle: `Open -> Split -> Tender -> Paid / Voided / PartialRefund`, ensuring balance conservation across all action interleavings). | Verifying production execution traces (`spock trace`) against a formal spec or proving inductive invariants over unbounded parameters. |
| **Limitations** | Restricted imperative TS subset—cannot run directly on Effect pipelines; models must live in dedicated `formal/*.model.ts` files. | Separate spec language adds cognitive overhead for subagents and contributors. |

**Decision**:
1. **Default (Phases 1–3)**: `effect/Arbitrary` property tests for all arithmetic, allocation, and pipeline invariants.
2. **State Machines (Phase 4)**: Adopt **`tla-ts`** for isolated POS check/split/tender/refund state-machine models (`packages/core/formal/*.model.ts`) to exhaustively verify transition safety and balance conservation without leaving the TypeScript toolchain.
3. **Optional Later**: Evaluate **`spock trace`** only if we add an event-sourced `@recipt/persistence` layer and want JSONL trace-replay verification against a formal spec.

## 7. Tree-Shaking & Linter Enforcement

- **Tree-shaking**: Every workspace package uses `"type": "module"`, `"sideEffects": false`, granular `"exports"` subpaths (including per-currency modules like `@recipt/money/currencies/USD`), `/*#__PURE__*/` where needed, `typescript/consistent-type-imports`, and `typescript/no-import-type-side-effects`.
- **No-comments rule (`recipt/no-comments`)**: Enforced in `oxlint.config.ts` across `packages/**` and `examples/**` (allowing only `/*#__PURE__*/` and `SAFETY:`) to prevent stale or hallucinated LLM commentary.
- **Linter-enforced boundaries**: `eslint/no-restricted-imports` in `oxlint.config.ts` forbids root `"effect"` barrel imports in `packages/*/src/**` and enforces the unidirectional dependency DAG (`money <- units <- core <- presets <- persistence`).
