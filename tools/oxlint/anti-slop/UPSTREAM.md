# Vendored anti-slop Oxlint plugins

Source: [K-Mistele/anti-slop](https://github.com/K-Mistele/anti-slop), installed with the
`install-anti-slop` skill in fresh-install mode. The tree is the skill's whole
`assets/anti-slop/` bundle at commit `82550e3682368fc31b4490c3891f6c8c8e07436c`. The skill was
removed after the installation was configured, as requested; this directory is the repository's
copy and is owned here.

Installed entry points:

- `index.ts` — the generic plugin, registered as `anti-slop`.
- `effect/index.ts` — the opt-in Effect plugin, registered as `anti-slop-effect`.
- `plugins/landmines.ts` — `@interfere/landmines/testing`, registered as `landmines`.
- `plugins/ai-guard.ts` — `eslint-plugin-ai-guard`, registered as `ai-guard`.
- `plugins/effect.ts` — cevr's `oxlint-plugin-effect`, registered as `effect`.
- `plugins/enfect.ts` — mpsuesser's `@enfect/oxlint`, registered as `enfect`.
- `modes/` and `integrity/` — the wrapper that adds `mode` to every rule, and the CLI behind
  `pnpm integrity`.

`martinfowler/`, `jev/`, `diff-rules/` and `xstate/` travel with the bundle but are not registered:
the repository has no direct `xstate` dependency, no Jev credential, and no diff-rule backend
installed. The wrappers are registered from `plugins/`, not from the packages directly, because the
generic, Effect, landmines, enfect and Effect rules accept `mode` through that wrapper.

The rules import `@oxlint/plugins`, pinned to the installed `oxlint` version (1.96.0) in the root
`pnpm-workspace.yaml` catalog, because the two are one API.

## Local deviations

None. The copied bundle is upstream's bytes unchanged; repository rule policy lives in
`oxlint.config.ts`.

## Verification

- `pnpm lint` loads every registered plugin through its TypeScript entry point and runs the
  type-aware pass through `effect-tsgo --tsrs-lint oxlint`: 0 errors.
- `pnpm typecheck`, `pnpm format:check` pass.
- `pnpm integrity` compares the working tree with the merge base of `HEAD` and the default branch;
  on the branch that adds anti-slop it reports the new ignores and overrides as expected until the
  install reaches the default branch.

## Updating

Follow the skill's update procedure (`references/update.md`): install the skill again, stage the
new bundle, diff it against this directory, review rule behaviour and configuration separately, and
record the incoming snapshot here. Replace this tree only after that review, and remove the skill
again when done.
