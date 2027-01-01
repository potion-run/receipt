// SAFETY: @effect-diagnostics nodeBuiltinImport:off unstableApiUsage:off apiStabilityLeak:off - the built-output test inspects dist artifacts and invokes Vite outside an Effect runtime
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const PACKAGE_NAMES = ["receipt"] as const;

const DistExportSchema = Schema.Struct({
  types: Schema.String,
  default: Schema.String,
});

const PackageManifestSchema = Schema.Struct({
  sideEffects: Schema.Boolean,
  exports: Schema.Record(Schema.String, Schema.String),
  publishConfig: Schema.Struct({
    exports: Schema.Record(Schema.String, DistExportSchema),
  }),
});

const SourceMapSchema = Schema.Struct({
  sources: Schema.Array(Schema.String),
});

type DistExport = typeof DistExportSchema.Type;

const readManifest = (packageDir: string): typeof PackageManifestSchema.Type =>
  Effect.runSync(
    Schema.decodeEffect(Schema.fromJsonString(PackageManifestSchema))(
      readFileSync(join(packageDir, "package.json"), "utf8"),
    ),
  );

const splitWildcard = (value: string): readonly [string, string] => {
  const [prefix, suffix] = Str.split(value, "*");

  return [prefix, suffix];
};

const expandTarget = (
  packageDir: string,
  subpath: string,
  source: string,
  target: DistExport,
): ReadonlyArray<{ source: string; types: string; default: string }> => {
  if (!Str.includes(subpath, "*")) {
    return [
      {
        source: join(packageDir, source),
        types: join(packageDir, target.types),
        default: join(packageDir, target.default),
      },
    ];
  }

  const [sourcePrefix, sourceSuffix] = splitWildcard(source);
  const [typesPrefix, typesSuffix] = splitWildcard(target.types);
  const [defaultPrefix, defaultSuffix] = splitWildcard(target.default);
  const sourceDir = join(packageDir, Str.replace(source, /\/\*[^/]*$/u, ""));
  const names = Array.filter(readdirSync(sourceDir), (name) => Str.endsWith(name, sourceSuffix));

  return Array.map(names, (name) => {
    const stem = Str.slice(name, 0, name.length - sourceSuffix.length);

    return {
      source: join(packageDir, `${sourcePrefix}${name}`),
      types: join(packageDir, `${typesPrefix}${stem}${typesSuffix}`),
      default: join(packageDir, `${defaultPrefix}${stem}${defaultSuffix}`),
    };
  });
};

const expectRelativeImportsResolve = (filePath: string, source: string): void => {
  for (const match of Str.matchAll(source, /["'](\.\.?\/[^"']+)["']/gu)) {
    const specifier = match[1];

    if (specifier === undefined) {
      continue;
    }

    expect(Str.endsWith(specifier, ".js")).toBe(true);
    expect(existsSync(resolve(dirname(filePath), specifier))).toBe(true);
  }
};

const verifyExpansion = (expansion: {
  readonly source: string;
  readonly types: string;
  readonly default: string;
}): Effect.Effect<void> =>
  Effect.gen(function* () {
    expect(existsSync(expansion.source)).toBe(true);
    expect(existsSync(expansion.default)).toBe(true);
    expect(existsSync(expansion.types)).toBe(true);
    expect(existsSync(`${expansion.types}.map`)).toBe(true);
    expectRelativeImportsResolve(expansion.default, readFileSync(expansion.default, "utf8"));
    expectRelativeImportsResolve(expansion.types, readFileSync(expansion.types, "utf8"));
    const loaded = yield* Effect.promise(() => import(pathToFileURL(expansion.default).href));
    expect(Record.keys(loaded).length).toBeGreaterThan(0);
  });

const verifyTarget = (
  packageDir: string,
  manifest: typeof PackageManifestSchema.Type,
  subpath: string,
  target: DistExport,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const source = manifest.exports[subpath];
    expect(source).toBeDefined();
    const expansions = expandTarget(packageDir, subpath, source ?? "", target);
    expect(expansions.length).toBeGreaterThan(0);
    yield* Effect.forEach(expansions, verifyExpansion, { concurrency: 1 });
  });

const verifyPackage = (root: string, packageName: string): Effect.Effect<void> =>
  Effect.gen(function* () {
    const packageDir = join(root, "packages", packageName);
    const manifest = readManifest(packageDir);
    expect(manifest.sideEffects).toBe(false);
    const publishKeys = Record.keys(manifest.publishConfig.exports).sort();
    const sourceKeys = Record.keys(manifest.exports).sort();
    expect(publishKeys).toEqual(sourceKeys);
    const targets = Record.toEntries(manifest.publishConfig.exports);
    yield* Effect.forEach(
      targets,
      ([subpath, target]) => verifyTarget(packageDir, manifest, subpath, target),
      { concurrency: 1 },
    );
  });

describe("built output", () => {
  it("resolves every published subpath export to clean ESM and declarations", () => {
    const root = fileURLToPath(new URL("../../../..", import.meta.url));

    return Effect.runPromise(
      Effect.forEach(PACKAGE_NAMES, (packageName) => verifyPackage(root, packageName), {
        concurrency: 1,
      }),
    );
  });

  it("tree-shakes built dist modules and barrel exports", () => {
    const root = fileURLToPath(new URL("../../../..", import.meta.url));
    const vite = join(root, "node_modules", ".bin", "vite");
    const scratch = join(root, ".tmp");
    mkdirSync(scratch, { recursive: true });
    const workDir = mkdtempSync(join(scratch, "build-output-"));
    const outDir = join(workDir, "out");
    const entry = join(workDir, "build-tree-shake.ts");
    const moneyDist = join(root, "packages", "receipt", "dist", "money");

    const importPath = (file: string): string => {
      const path = relative(workDir, join(moneyDist, file));

      return Str.startsWith(path, ".") ? path : `./${path}`;
    };

    try {
      writeFileSync(
        entry,
        Array.join(
          [
            'import * as Effect from "effect/Effect";',
            `import { Money } from "${importPath("index.js")}";`,
            `import { USD } from "${importPath("currencies/USD.js")}";`,
            "",
            "export const snapshot = Money.toSnapshot(Effect.runSync(Money.make(USD, 1250n, 2)));",
            "",
          ],
          "\n",
        ),
      );

      const result = spawnSync(
        vite,
        [
          "build",
          "--ssr",
          entry,
          "--outDir",
          outDir,
          "--sourcemap",
          "--minify",
          "false",
          "--logLevel",
          "error",
          "--emptyOutDir",
        ],
        { cwd: root, encoding: "utf8" },
      );

      expect(result.status).toBe(0);
      expect(result.stderr).toBe("");

      const sourceMap = Effect.runSync(
        Schema.decodeEffect(Schema.fromJsonString(SourceMapSchema))(
          readFileSync(join(outDir, "build-tree-shake.js.map"), "utf8"),
        ),
      );

      const sources = sourceMap.sources;

      const currencySources = Array.filter(sources, (source) =>
        Str.includes(source, "/packages/receipt/dist/money/currencies/"),
      );

      expect(
        Array.some(sources, (source) =>
          Str.endsWith(source, "/packages/receipt/dist/money/Money.js"),
        ),
      ).toBe(true);
      expect(
        Array.some(sources, (source) =>
          Str.endsWith(source, "/packages/receipt/dist/money/currencies/USD.js"),
        ),
      ).toBe(true);
      expect(Array.map(currencySources, (source) => Str.split(source, "/").at(-1))).toEqual([
        "USD.js",
      ]);
      expect(Array.some(sources, (source) => Str.includes(source, "/packages/receipt/src/"))).toBe(
        false,
      );
      expect(
        Array.some(sources, (source) =>
          Str.endsWith(source, "/packages/receipt/dist/money/Format.js"),
        ),
      ).toBe(false);
      expect(
        Array.some(sources, (source) =>
          /\/packages\/receipt\/dist\/(units|presets|printer|persistence)\//u.test(source),
        ),
      ).toBe(false);
      expect(
        Array.some(sources, (source) => /\/packages\/receipt\/dist\/[A-Z][^/]+\.js$/u.test(source)),
      ).toBe(false);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  });
});
