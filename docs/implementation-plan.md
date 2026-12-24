# Implementation Plan (Subagent Orchestration)

This plan decomposes `recipt` into atomic, verifiable work units designed for orchestration with `pi` DeepSeek subagents.

## Orchestration Protocol

1. **One work unit per subagent**: Dispatch a single task ID (`M0-1`, `M1-2`, etc.) per subagent turn. Tasks in the same **Parallel Group** touch disjoint files and may run concurrently.
2. **Minimal context injection**: Give each subagent only:
   - `AGENTS.md`
   - The specific task block from this file
   - The exact `.agent_sources` files listed under **References**
   - Already-completed files in the target package that the task imports
3. **Hard guardrails (enforced by `pnpm lint`)**:
   - Zero comments in `packages/**` and `examples/**` (`recipt/no-comments`); only `/*#__PURE__*/` and `SAFETY:` are allowed.
   - Subpath imports only from `effect/*` in `packages/*/src/**` (never `from "effect"`).
   - No `any`, no `unknown` parameters/returns, no `instanceof`, no object parameters where `anti-slop/no-object-parameters` applies, generic `Array<T>` / `ReadonlyArray<T>`.
   - Every package sets `"type": "module"`, `"sideEffects": false`, and explicit `"exports"`.
4. **Definition of Done for every work unit**:
   ```sh
   pnpm format:check && pnpm typecheck && pnpm lint && pnpm test
   ```
   A work unit is incomplete until all four commands exit `0` with no skipped or assertionless tests.

---

## Milestone 0 — Workspace & Test Harness

### `M0-1` — Vitest & Workspace Test Setup
- **Depends on**: none
- **Targets**: `pnpm-workspace.yaml`, `package.json`, `vitest.config.ts`, `tsconfig.base.json`
- **Scope**:
  - Add `vitest` to `pnpm-workspace.yaml` catalog and root `devDependencies`.
  - Add `"test": "vitest run"` script to root `package.json`.
  - Create minimal `vitest.config.ts` covering `packages/*/test/**/*.test.ts`.
  - Confirm `tsconfig.base.json` supports workspace package resolution and strict ESM.
- **Done**: `pnpm format:check && pnpm typecheck && pnpm lint` pass; `pnpm test` runs cleanly (with `--passWithNoTests` or initial smoke test).

---

## Milestone 1 — `@recipt/money`

### `M1-1` — Package Scaffold, Errors & Currency Model
- **Depends on**: `M0-1`
- **References**:
  - `.agent_sources/github.com/Effect-TS/effect/LLMS.md`
  - `.agent_sources/github.com/dinerojs/dinero.js/packages/dinero.js/src/core/types/`
- **Targets**:
  - `packages/money/package.json` (`"name": "@recipt/money"`, `"sideEffects": false`, granular `exports`: `.`, `./Money`, `./Currency`, `./Error`, `./Rounding`, `./currencies/*`)
  - `packages/money/tsconfig.json`
  - `packages/money/src/Error.ts` (`CurrencyMismatchError`, `InvalidScaleError`, `InvalidRatiosError`, `DivisionByZeroError`, `InvalidAmountError` via `Schema.TaggedError`)
  - `packages/money/src/Currency.ts` (`Currency<Code>` interface + `Currency.make`, `Currency.Schema`, `Equal`/`Hash`)
  - `packages/money/src/Rounding.ts` (re-export/alias `BigDecimal.RoundingMode` + `RoundingPolicy` `Context.Reference` defaulting to `"half-even"`)
- **Done**: Typechecks, lints, unit tests for `Currency` equality/schema and error tags.

### `M1-2` — Tree-Shakeable ISO-4217 Currency Modules
- **Depends on**: `M1-1`
- **Parallel with**: `M1-3`
- **References**:
  - `.agent_sources/github.com/dinerojs/dinero.js/packages/dinero.js/src/currencies/`
- **Targets**:
  - `packages/money/src/currencies/<CODE>.ts` (start with common ISO-4217 set + non-decimal `MGA`/`MRU` and zero-decimal `JPY`/`KRW` + 3-decimal `BHD`/`KWD`)
  - `packages/money/src/currencies/index.ts` (re-exports only; never imported by core `Money.ts`)
  - `packages/money/test/Currency.test.ts`
- **Done**: Individual currency files have zero cross-currency imports; `USD`, `EUR`, `GBP`, `JPY`, `INR`, `KWD`, `MGA` validated.

### `M1-3` — `Money<C>` Core Value Object & Arithmetic
- **Depends on**: `M1-1`
- **Parallel with**: `M1-2`
- **References**:
  - `.agent_sources/github.com/Effect-TS/effect/packages/effect/src/BigDecimal.ts`
  - `.agent_sources/github.com/Effect-TS/effect/packages/effect/src/Rational.ts`
  - `.agent_sources/github.com/dinerojs/dinero.js/packages/dinero.js/src/core/api/`
- **Targets**:
  - `packages/money/src/Money.ts`
  - Implement `TypeId = "~recipt/Money"`, `Equal`, `Hash`, `Pipeable`, `Inspectable`, `Order`, `Combiner`, `Schema`.
  - Constructors: `make`, `fromMinorUnits`, `fromBigDecimal`, `zero`.
  - Scale ops: `normalizeScale`, `transformScale`, `trimScale`.
  - Arithmetic (`dual` data-first/data-last): `add`, `subtract`, `multiply` (by `bigint` or `Rational` + rounding), `negate`, `abs`.
  - Predicates & comparisons: `equal`, `compare`, `lessThan`, `lessThanOrEqual`, `greaterThan`, `greaterThanOrEqual`, `isZero`, `isPositive`, `isNegative`, `hasSubUnits`, `haveSameCurrency`, `minimum`, `maximum`.
  - Formatting & snapshots: `toDecimal`, `toUnits`, `toSnapshot`.
- **Done**: Unit tests cover decimal, zero-decimal (`JPY`), 3-decimal (`KWD`), and non-decimal (`MGA`) currencies.

### `M1-4` — `allocate`, FX `convert`, and `effect/Arbitrary` Property Suite
- **Depends on**: `M1-2`, `M1-3`
- **References**:
  - `.agent_sources/github.com/dinerojs/dinero.js/packages/dinero.js/src/core/api/allocate.ts`
  - `.agent_sources/github.com/dinerojs/dinero.js/packages/dinero.js/src/core/api/convert.ts`
  - `.agent_sources/github.com/Effect-TS/effect/packages/effect/src/Arbitrary.ts`
- **Targets**:
  - `packages/money/src/Allocate.ts` (`allocate` with remainder strategies: `"first"`, `"last"`, `"largest-remainder"`, `"highest-value"`; scaled ratios; `InvalidRatiosError`)
  - `packages/money/src/Convert.ts` (`convert` using exact `Rational` FX rates + rounding)
  - `packages/money/src/index.ts`
  - `packages/money/test/Money.property.test.ts` (using `effect/Arbitrary`)
- **Required Property Invariants**:
  - `add(a, zero) === a`, `add(a, b) === add(b, a)`, `add(add(a, b), c) === add(a, add(b, c))`
  - `subtract(add(a, b), b) === a`
  - `sum(allocate(m, ratios)) === m` for all valid positive/zero ratios (positive & negative amounts)
  - `Schema` decode/encode round-trip preserves `Equal.equals`
  - `trimScale` preserves monetary equivalence

---

## Milestone 2 — `@recipt/units`

### `M2-1` — Package Scaffold, `Quantity<U>` & Commerce Units
- **Depends on**: `M1-4`
- **References**:
  - `.agent_sources/github.com/Effect-TS/effect/packages/effect/src/Rational.ts`
- **Targets**:
  - `packages/units/package.json` (`"name": "@recipt/units"`, `"sideEffects": false`, granular `exports`)
  - `packages/units/tsconfig.json`
  - `packages/units/src/Unit.ts` (phantom unit descriptors + `Unit.custom`)
  - `packages/units/src/Quantity.ts` (`Quantity<U>` backed by `effect/Rational`, `Equal`, `Hash`, `Pipeable`, `Order`, `Schema`, `add`, `subtract`, `scale`, `ratio`)
  - `packages/units/src/Count.ts`, `Mass.ts`, `Volume.ts`, `Length.ts`, `Duration.ts`
- **Done**: Compile-time tests (`expectTypeOf`) confirm `Mass + Volume` is a type error; unit tests cover SI & imperial conversions.

### `M2-2` — `Rate<Num, Den>` (`per` / `at`) & Property Tests
- **Depends on**: `M2-1`
- **Targets**:
  - `packages/units/src/Rate.ts` (`per`, `at`, `invert`, `compose`, bridge `Rate<Money<C>, U>` -> exact `Money<C>` with rounding)
  - `packages/units/src/index.ts`
  - `packages/units/test/Units.property.test.ts` (using `effect/Arbitrary`)
- **Required Property Invariants**:
  - `at(per(a, b), b)` equals `a` exactly (no float drift)
  - Unit conversion round-trip (`kg -> lb -> kg`) is exact in `Rational`

---

## Milestone 3 — `@recipt/core`

### `M3-1` — Domain Models (`Schema.Class`) & Accounting Invariants
- **Depends on**: `M2-2`
- **Targets**:
  - `packages/core/package.json` (`"name": "@recipt/core"`, `"sideEffects": false`, granular `exports`)
  - `packages/core/tsconfig.json`
  - `packages/core/src/Error.ts` (`PricingError` tagged errors)
  - `packages/core/src/Model.ts` (`LineItem`, `Modifier`, `Adjustment`, `TaxLine`, `FeeLine`, `TipLine`, `RoundingLine`, `PricingState`, `ReceiptSnapshot`)
  - `packages/core/src/Ledger.ts` (pure total calculators + `assertBalanced` invariant checker)
- **Done**: `Schema` round-trip tests for all models; `Ledger.totals` computes gross, discounts, fees, tax, rounding, tip, grandTotal.

### `M3-2` — `PricingRule`, Pipeline & Combinators
- **Depends on**: `M3-1`
- **Targets**:
  - `packages/core/src/Rule.ts` (`PricingRule<Ctx, E, R>`, `identity`, `sequence`, `when`, `forLines`, `bestOf`, `exclusive`, `cap`, `allocate`)
  - `packages/core/src/Pipeline.ts` (`evaluate`, `evaluatePure`)
  - `packages/core/test/Rule.test.ts`
- **Done**: Pure and effectful rules compose; `bestOf` never mutates sibling candidate states.

### `M3-3` — Discounts, Fees, Tips & Serializable Rule Specs
- **Depends on**: `M3-2`
- **Parallel with**: `M3-4`
- **Targets**:
  - `packages/core/src/Discount.ts` (line & order percent, fixed, fixed-price override, Buy X Get Y, tiered volume, pro-rata allocation)
  - `packages/core/src/Fee.ts` (fixed & percent fees/service charges with `isTaxable` & `isDiscountable`)
  - `packages/core/src/Tip.ts` (post-tax non-taxable tips, pre-tax vs post-tax suggestion helpers)
  - `packages/core/src/Spec.ts` (`DiscountSpec`, `ConditionSpec`, `FeeSpec` `Schema.Union` + `Rule.fromSpec`)
- **Done**: DB-serializable JSON specs decode via `Schema` and execute identically to code rules.

### `M3-4` — Tax Engine & Pluggable Service Ports
- **Depends on**: `M3-2`
- **Parallel with**: `M3-3`
- **Targets**:
  - `packages/core/src/Service.ts` (`PriceBook`, `TaxResolver`, `FxProvider` via `Context.Service`; `AllocationRemainderPolicy` via `Context.Reference`)
  - `packages/core/src/Tax.ts` (tax-exclusive, tax-inclusive, compound/cascading taxes, tax-inclusive discount back-out, per-line tax categories)
  - `packages/core/test/Tax.test.ts`
- **Done**: Verified against US sales tax (exclusive), EU/UK VAT (inclusive + inclusive discounts), and compound tax cases.

### `M3-5` — Core `effect/Arbitrary` Property Test Suite
- **Depends on**: `M3-3`, `M3-4`
- **Targets**:
  - `packages/core/src/index.ts`
  - `packages/core/test/Pricing.property.test.ts`
- **Required Property Invariants**:
  - Conservation of money: `gross - discounts + fees + tax + rounding === grandTotal`
  - Pro-rata order discount allocations across lines sum exactly to the order discount
  - `bestOf(a, b)` produces `grandTotal <= min(total(a), total(b))`
  - Pure evaluation is deterministic and idempotent

---

## Milestone 4 — POS Lifecycles, Formal Models & `@recipt/presets`

### `M4-1` — Split Checks, Partial Refunds & Cash Rounding
- **Depends on**: `M3-5`
- **Targets**:
  - `packages/core/src/Split.ts` (by seat/item, even $N$-way, custom amount; shared fractional items)
  - `packages/core/src/Refund.ts` (line-level & partial refunds reversing allocated discounts and taxes)
  - `packages/core/src/CashRounding.ts` (tender-specific increment rounding, e.g., 5-cent Swedish/Canadian rounding)
  - `packages/core/test/SplitRefund.property.test.ts` (`sum(splits) === masterTotal`, full line-by-line refund equals paid total)

### `M4-2` — `tla-ts` Formal State-Machine Verification
- **Depends on**: `M4-1`
- **Parallel with**: `M4-3`
- **Targets**:
  - `packages/core/formal/check-lifecycle.model.ts` (finite state model for `Open -> Split -> PartialTender -> Paid / Voided / PartialRefund` with invariants: no over-refund, paid sum equals check total, void impossible after tender)
  - Add `formal:check` script to verify via `tla-ts`.
- **Done**: `tla-ts` explores state space with zero invariant violations.

### `M4-3` — `@recipt/presets` & Runnable Examples
- **Depends on**: `M4-1`
- **Parallel with**: `M4-2`
- **Targets**:
  - `packages/presets/package.json` (`"name": "@recipt/presets"`, `"sideEffects": false`)
  - `packages/presets/src/Ecommerce.ts`, `RetailPos.ts`, `RestaurantPos.ts`, `index.ts`
  - `examples/ecommerce-checkout/`, `examples/restaurant-pos/`
- **Done**: Presets use only `@recipt/core` public APIs; examples run end-to-end and pass all gates.

---

## Milestone 5 — Optional `@recipt/persistence`

### `M5-1` — Store Ports & In-Memory Reference Layers
- **Depends on**: `M4-3`
- **Targets**:
  - `packages/persistence/package.json` (`"name": "@recipt/persistence"`, `"sideEffects": false`)
  - `packages/persistence/src/CheckStore.ts`, `ReceiptStore.ts`, `Memory.ts`
- **Done**: In-memory layers pass CRUD, snapshot immutability, and optimistic-version tests.

### `M5-2` — `effect/sql` & `effect/persistence` Adapters
- **Depends on**: `M5-1`
- **Targets**:
  - `packages/persistence/src/Sql.ts` (SQLite/Postgres adapters using `effect/sql`)
  - `packages/persistence/src/CachedPriceBook.ts` (using `effect/persistence/PersistedCache`)
- **Done**: Integration tests pass against in-memory SQLite; evaluate `leostera/spock` (`spock trace`) if event-sourced trace checking is required.
