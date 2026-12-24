# recipt

A pnpm monorepo built on Effect.

## Layout

| Directory | What it is |
| --- | --- |
| `packages/*` | workspace packages (`money`, `units`, `core`, `presets`, `persistence`) |
| `examples/*` | workspace examples |
| `scripts` | repository tooling, including source mirror vendoring |
| `tools/oxlint/anti-slop` | vendored anti-slop Oxlint plugins |

## Gates

```sh
pnpm format:check && pnpm typecheck && pnpm lint && pnpm test
```

`pnpm vendor:agent-sources` mirrors the reference sources under `.agent_sources/`.
