# recipt

A pnpm monorepo built on Effect v4 (`effect` catalog pin) for composable pricing and commerce equations.

## Layout & Boundaries

- `packages/receipt` (`@potion.run/receipt`) — Unified, tree-shakeable package modeled after Effect v4's `packages/effect`, with domain boundaries enforced via `oxlint.config.ts`:
  - `src/*.ts` (`@potion.run/receipt/*`) — Core pricing models, rules, pipelines, tax/discount/fee primitives, immutable `ReceiptSnapshot`. Pure & storage-agnostic.
  - `src/money/` (`@potion.run/receipt/money/*`) — Effect-native Dinero.js port (`Money`, `Currency`, `allocate`, rounding, FX). Leaf domain.
  - `src/units/` (`@potion.run/receipt/units/*`) — Exact commerce `Quantity` & `Rate` (`per`/`at`, `effect/Rational`). Depends only on `effect` and `money`.
  - `src/presets/` (`@potion.run/receipt/presets/*`) — E-commerce, Retail POS, and Restaurant POS pipelines built solely from core.
  - `src/printer/` (`@potion.run/receipt/printer/*`) — Composable receipt `Doc` AST, pure ESC/POS & StarPRNT byte encoders, SVG/text previewers, and pluggable `PrinterTransport` adapters.
  - `src/persistence/` (`@potion.run/receipt/persistence/*`) — Optional store ports & adapters.
- `examples/*` — Runnable usage examples.

## Docs

- `VISION.md` — Core principles.
- `docs/research.md` — Prior art, design decisions, formal verification & DB boundary patterns.
- `ROADMAP.md` — Milestone overview.

## Coding Rules (Enforced by Linter)

- **No comments** in `packages/**` and `examples/**` (`recipt/no-comments`); only `/*#__PURE__*/` and `SAFETY:` are permitted.
- **Subpath imports only** from `effect/*` in `packages/*/src/**` (never `import ... from "effect"`).
- **Effect v4 idioms**: `Context.Service` / `Context.Reference`, `Schema.Class` / `Schema.TaggedError`, `Effect.fn` / `Effect.fnUntraced`, `dual`, `Equal`/`Hash`/`Pipeable`/`Inspectable`, generic `Array<T>` / `ReadonlyArray<T>`.
- **Tree-shakeable**: every package sets `"sideEffects": false` and explicit `"exports"` subpaths.
- **Property tests**: test algebraic & accounting invariants with `effect/Arbitrary` (`Arbitrary.schema`, `Arbitrary.checkEffect`).

## Tooling & Gates

- `pnpm format` / `pnpm format:check` — oxfmt
- `pnpm typecheck` — tsrs
- `pnpm lint` / `pnpm lint:fix` — oxlint (`effect-tsgo --tsrs-lint`) with anti-slop, Effect, boundary, and `recipt/no-comments` rules
- `pnpm integrity` — repository integrity checks

`pnpm-workspace.yaml` holds the single dependency catalog; workspace packages use `catalog:`.

## Agent Sources

Reference-only shallow clones live under `.agent_sources/github.com/<owner>/<repo>` (populate with `pnpm vendor:agent-sources`):

- `Effect-TS/effect` — Effect v4 source (`packages/effect/src/`, `LLMS.md`, `packages/tools/oxc/oxlintrc.json`).
- `dinerojs/dinero.js` (`v2.0.2`) — Money, scale, rounding, and allocation semantics.
- `at-point-of-sale/ReceiptPrinterEncoder` (`v4.0.0`, MIT) — ESC/POS, StarLine, and StarPRNT byte encoding semantics.
