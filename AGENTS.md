# recipt

A pnpm monorepo built on Effect. Workspace packages live under `packages/` and examples under
`examples/`.

## Tooling

- `pnpm format` / `pnpm format:check` — oxfmt
- `pnpm lint` / `pnpm lint:fix` — oxlint with the vendored anti-slop plugins, run through
  `effect-tsgo --tsrs-lint`
- `pnpm typecheck` — tsrs
- `pnpm integrity` — anti-slop's repository integrity checks

`pnpm-workspace.yaml` holds the single catalog for dependency versions; workspace packages declare
`catalog:` instead of a version.

## Agent sources

Source mirrors live under `.agent_sources/github.com/<owner>/<repo>`, each a shallow clone with an
`.agent-source.json` record beside it. Run `pnpm vendor:agent-sources` to populate them and pass
`--refresh` to re-clone at the current pins. The mirrors are reference-only, never dependencies, and
are ignored by git, typecheck, lint and format.

Only two sources are mirrored:

- `Effect-TS/effect` at the `effect` catalog pin — read `packages/effect/src/` and its `AGENTS.md`.
- `dinerojs/dinero.js` at `v2.0.2` — reference for money, rounding and allocation semantics.
