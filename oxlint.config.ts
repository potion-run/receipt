import { presets } from "@effect/tsgo/oxlint-presets";
import { Array, Record, Struct } from "effect";
import { defineConfig, type OxlintConfig } from "oxlint";

/**
 * Every `effecttsgo/*` rule from the `@effect/tsgo` presets is enabled at
 * `error`, except `missing-pipeable-signature`, which demands Effect-style
 * data-last overloads on every exported function. The presets are extended so
 * the type-aware rules load, then promoted so a first violation fails lint.
 *
 * A rule this tree satisfies is `error`. A rule whose advice does not describe
 * this repository is `off` with the reason beside it. Findings are fixed at
 * their cause, never with a disable comment.
 */
const effectTsgoPresets = Record.values(presets);

const effectTsgoRules = Array.flatMap(effectTsgoPresets, (preset) =>
  preset.rules === undefined ? [] : Struct.keys(preset.rules),
);

export default defineConfig({
  extends: effectTsgoPresets,
  options: {
    reportUnusedDisableDirectives: "error",
    typeAware: true,
  },
  plugins: ["import", "typescript", "node", "unicorn", "oxc"],
  ignorePatterns: [
    "**/lib/**",
    "**/dist/**",
    "**/node_modules/**",
    "**/fixtures/**",
    "**/.agent/**",
    "**/.agents/**",
    "**/.claude/**",
    "**/.codex/**",
    "**/.continue/**",
    "**/.cursor/**",
    "**/.gemini/**",
    "**/.opencode/**",
    "**/.pi/**",
    "**/.roo/**",
    "**/.windsurf/**",
    "**/.agent_sources/**",
    "**/.agent-sources/**",
    // Vendored anti-slop rules and their upstream tests; see
    // `tools/oxlint/anti-slop/UPSTREAM.md`.
    "tools/oxlint/anti-slop/**",
  ],
  jsPlugins: [
    { name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" },
    { name: "anti-slop-effect", specifier: "./tools/oxlint/anti-slop/effect/index.ts" },
    { name: "landmines", specifier: "./tools/oxlint/anti-slop/plugins/landmines.ts" },
    { name: "ai-guard", specifier: "./tools/oxlint/anti-slop/plugins/ai-guard.ts" },
    { name: "effect", specifier: "./tools/oxlint/anti-slop/plugins/effect.ts" },
    { name: "enfect", specifier: "./tools/oxlint/anti-slop/plugins/enfect.ts" },
    { name: "recipt", specifier: "./tools/oxlint/recipt/index.ts" },
  ],
  rules: {
    ...Record.fromEntries(Array.map(effectTsgoRules, (rule): [string, "error"] => [rule, "error"])),
    "effecttsgo/missing-pipeable-signature": "off",

    // Generic anti-slop rules.
    "anti-slop/max-ternary-depth": ["error", { maxDepth: 2 }],
    "oxc/no-accumulating-spread": "error",
    complexity: ["warn", { max: 15 }],
    "typescript/no-non-null-assertion": "error",
    "anti-slop/no-array-filter-map": "error",
    "anti-slop/no-reduce-accumulator-copy": "error",
    "anti-slop/no-chained-type-assertions": "error",
    "anti-slop/no-conditional-spread": "error",
    "anti-slop/no-dev-env-branch": "error",
    "anti-slop/no-disabled-type-assertion-rules": "error",
    "anti-slop/no-instanceof": "error",
    "anti-slop/no-known-value-widening": "error",
    "anti-slop/no-module-mocking": "error",
    "anti-slop/no-object-parameters": "error",
    "anti-slop/no-reflect-apply": "error",
    "anti-slop/no-reflect-get": "error",
    "anti-slop/no-reprovide-ambient-service": "error",
    "anti-slop/no-runtime-typeof": "error",
    "anti-slop/no-shape-in-symbol-names": "error",
    "anti-slop/no-unknown-parameters": "error",
    "anti-slop/no-unknown-returns": "error",
    "anti-slop/no-unknown-type-aliases": "error",
    "anti-slop/no-unsafe-dictionary-type": "error",
    "anti-slop/no-widen-then-assert": "error",
    "anti-slop/require-readable-spacing": "error",
    "anti-slop/require-safety-comment-for-type-assertion": "error",

    // Testing rules from @interfere/landmines/testing.
    "landmines/strict-msw": "error",
    "landmines/no-fixed-sleep": "error",
    "landmines/no-unsignaled-poll": "error",
    "landmines/no-flake-masking": "error",

    // Shortcut rules from eslint-plugin-ai-guard.
    "ai-guard/no-placeholder-implementation": "error",
    "ai-guard/no-test-env-branch": "error",
    "ai-guard/no-tautological-assertion": "error",
    "ai-guard/no-assertionless-test": "error",
    "ai-guard/no-undeclared-import": "error",
    "ai-guard/no-silent-fallback": "error",

    // Native Oxlint rules adopted from cloudflare/oxlint-config.
    eqeqeq: "error",
    curly: "error",
    "prefer-const": "error",
    "no-var": "error",
    "no-self-compare": "error",
    "no-useless-assignment": "error",
    "preserve-caught-error": "error",
    "no-promise-executor-return": "error",
    "no-fallthrough": "error",
    "array-callback-return": "error",
    "no-empty": "error",
    "no-warning-comments": ["error", { terms: ["@nocommit"] }],
    "no-console": "error",
    "typescript/no-explicit-any": "error",
    "typescript/no-unsafe-assignment": "error",
    "typescript/no-unsafe-call": "error",
    "typescript/no-unsafe-member-access": "error",
    "typescript/no-unsafe-argument": "error",
    "typescript/no-unsafe-return": "error",
    "typescript/no-unsafe-type-assertion": "error",
    "typescript/switch-exhaustiveness-check": [
      "error",
      {
        allowDefaultCaseForExhaustiveSwitch: true,
        considerDefaultExhaustiveForUnions: true,
      },
    ],
    "typescript/no-misused-promises": "error",
    "typescript/return-await": ["error", "error-handling-correctness-only"],

    // Opt-in Effect service and Layer architecture rules.
    "anti-slop-effect/no-manual-effect-error-tag": "error",
    "anti-slop-effect/no-manual-tag-comparison": "error",
    "anti-slop-effect/no-manual-tagged-construction": "error",
    "anti-slop-effect/no-manual-tagged-type": "error",
    "anti-slop-effect/no-ordie-in-service-construction": "error",
    "anti-slop-effect/no-service-constructor-imports": "error",
    "anti-slop-effect/no-service-parameters": "error",
    "anti-slop-effect/no-static-effect-service-forwarders": "error",
    "anti-slop-effect/no-test-code-in-src": "error",
    "anti-slop-effect/no-unbounded-retry": "error",
    "anti-slop-effect/prefer-effect-match": "error",
    "anti-slop-effect/prefer-tagged-error-handling": "error",
    "anti-slop-effect/prefer-yield-service": "error",
    "anti-slop-effect/require-cause-when-narrowing": "error",
    "anti-slop-effect/require-operation-span": "error",
    "anti-slop-effect/require-service-make-layer": "error",
    "anti-slop-effect/stream-large-files": "error",
    "anti-slop-effect/throw-in-effect-gen": "error",

    // cevr/effect-oxlint rules for Effect 4.1 or later.
    "effect/noAliasTestLayer": "error",
    "effect/noEagerAcquire": "error",
    "effect/noManagedRuntimeInEffect": "error",
    "effect/noPerCallCacheConstruction": "error",
    "effect/noPointFreeLog": "error",
    "effect/noRunCollectOnUnboundedStream": "error",
    "effect/noSilentCatchAll": "error",
    "effect/noUnboundedConcurrency": "error",
    "effect/requireSuppressionReason": "error",
    "effect/requireForceKillAfter": "error",
    "effect/noLocaleCompare": "error",
    "effect/noDynamicImports": "error",

    // mpsuesser/enfect rules.
    "enfect/effect-promise-vs-trypromise": "error",
    "enfect/prefer-redacted-config": "error",
    "enfect/avoid-option-getorthrow": "error",
    "enfect/effect-run-in-body": "error",
    "enfect/no-cause-in-http-response": "error",
    "enfect/no-effect-ignore-then-as": "error",
    "enfect/avoid-expect-in-if": "error",
    "enfect/yield-in-for-loop": "warn",
    "enfect/prefer-duration-constructors": "error",
    "enfect/avoid-mutable-state": "error",
    "enfect/prefer-option-over-null": "error",

    // Effect repo conventions & tree-shaking hygiene.
    "typescript/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
    "typescript/no-import-type-side-effects": "error",
    "typescript/array-type": ["error", { default: "generic", readonly: "generic" }],
    "import/no-duplicates": "error",
    "import/no-self-import": "error",
    "import/no-empty-named-blocks": "error",
    "import/no-cycle": "error",
    "unicorn/prefer-array-flat-map": "error",
  },
  overrides: [
    {
      files: ["packages/**", "examples/**"],
      rules: {
        "recipt/no-comments": "error",
      },
    },
    {
      files: ["packages/*/src/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/Effect', 'effect/Schema') instead of the root 'effect' barrel.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/receipt/src/money/*.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/BigDecimal', 'effect/Schema') instead of the root 'effect' barrel.",
              },
              {
                regex:
                  "^(\\.\\./|@potion\\.run/receipt/(units|barcode|presets|printer|persistence|[A-Z])|effect/(sql|persistence)(/|$))",
                message:
                  "money is a leaf domain and must not depend on units, barcode, core, presets, printer, or persistence.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/receipt/src/money/currencies/*.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/BigDecimal', 'effect/Schema') instead of the root 'effect' barrel.",
              },
              {
                regex:
                  "^(\\.\\./\\.\\./|@potion\\.run/receipt/(units|barcode|presets|printer|persistence|[A-Z])|effect/(sql|persistence)(/|$))",
                message:
                  "money is a leaf domain and must not depend on units, barcode, core, presets, printer, or persistence.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/receipt/src/barcode/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/Effect', 'effect/Schema') instead of the root 'effect' barrel.",
              },
              {
                regex:
                  "^(\\.\\./|@potion\\.run/receipt/(money|units|presets|printer|persistence|[A-Z])|effect/(sql|persistence)(/|$))",
                message:
                  "barcode is a leaf domain and must not depend on money, units, core, presets, printer, or persistence.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/receipt/src/units/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/Rational') instead of the root 'effect' barrel.",
              },
              {
                regex:
                  "^(\\.\\./(barcode|presets|printer|persistence|[A-Z])|@potion\\.run/receipt/(barcode|presets|printer|persistence|[A-Z])|effect/(sql|persistence)(/|$))",
                message:
                  "units must only depend on effect and money, never barcode, core, presets, printer, or persistence.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/receipt/src/*.ts"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/Effect') instead of the root 'effect' barrel.",
              },
              {
                regex:
                  "^(\\./(presets|printer|persistence)(/|$)|@potion\\.run/receipt/(presets|printer|persistence)(/|$)|effect/(sql|persistence)(/|$))",
                message:
                  "core modules must stay pure and storage-agnostic; never import presets, printer, or persistence/sql.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/receipt/src/presets/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/Effect') instead of the root 'effect' barrel.",
              },
              {
                regex:
                  "^(\\.\\./persistence(/|$)|@potion\\.run/receipt/persistence(/|$)|effect/(sql|persistence)(/|$))",
                message: "presets must remain storage-agnostic.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["packages/receipt/src/printer/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex: "^effect$",
                message:
                  "Import from tree-shakeable subpaths (e.g. 'effect/Effect') instead of the root 'effect' barrel.",
              },
              {
                regex:
                  "^(\\.\\./(presets|persistence)(/|$)|@potion\\.run/receipt/(presets|persistence)(/|$)|effect/(sql|persistence)(/|$))",
                message: "printer must not depend on presets or persistence/sql.",
              },
            ],
          },
        ],
      },
    },
    {
      // The shared test override, merged across anti-slop-effect, cevr and enfect.
      files: ["**/*.test.*", "**/*.spec.*", "**/test/**", "**/tests/**", "**/__tests__/**"],
      rules: {
        complexity: "off",
        "anti-slop-effect/throw-in-effect-gen": "off",
        "effect/noUnboundedConcurrency": "off",
        "enfect/effect-promise-vs-trypromise": "off",
        "enfect/avoid-option-getorthrow": "off",
        "enfect/effect-run-in-body": "off",
        "typescript/no-explicit-any": "off",
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-member-access": "off",
      },
    },
    {
      // CommonJS files and JS tool configs can only load modules with require().
      files: ["**/*.cjs", "**/*.mjs", "**/*.config.js"],
      rules: { "effect/noDynamicImports": "off" },
    },
    {
      // Untyped JavaScript has no types to check against.
      files: ["**/*.{js,jsx,mjs,cjs}"],
      rules: {
        "typescript/no-unsafe-argument": "off",
        "typescript/no-unsafe-assignment": "off",
        "typescript/no-unsafe-call": "off",
        "typescript/no-unsafe-member-access": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
  ],
} satisfies OxlintConfig);
