// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, no-console -- a standalone CLI outside any Effect runtime, so Effect's platform services and logger do not apply

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Array from "effect/Array";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";

const PACKAGE_NAMES: ReadonlyArray<string> = [
  "@recipt/money",
  "@recipt/units",
  "@recipt/core",
  "@recipt/presets",
  "@recipt/persistence",
  "@recipt/printer",
];

const root = fileURLToPath(new URL("..", import.meta.url));

const PackedFileSchema = Schema.Struct({
  path: Schema.String,
});

const ExportTargetSchema = Schema.Struct({
  types: Schema.String,
  default: Schema.String,
});

const PackedPackageSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  filename: Schema.String,
  files: Schema.Array(PackedFileSchema),
  manifest: Schema.Struct({
    exports: Schema.Record(Schema.String, ExportTargetSchema),
  }),
});

type PackedPackage = typeof PackedPackageSchema.Type;

const decodePackedPackage = (stdout: string): PackedPackage =>
  Exit.match(Schema.decodeExit(Schema.fromJsonString(PackedPackageSchema))(stdout), {
    onSuccess: (packed) => packed,
    onFailure: (cause) => {
      throw new Error("pnpm pack did not report a valid packed package", { cause });
    },
  });

const packPackage = (packageName: string, destination: string): PackedPackage => {
  const result = spawnSync(
    "pnpm",
    ["--filter", packageName, "pack", "--pack-destination", destination, "--json"],
    { cwd: root, encoding: "utf8" },
  );

  if (result.error !== undefined) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`pnpm pack failed for ${packageName}: ${Str.trim(result.stderr)}`);
  }

  return decodePackedPackage(result.stdout);
};

const normalizeTarget = (target: string): string =>
  Str.startsWith(target, "./") ? Str.slice(target, 2) : target;

const matchesTarget = (file: string, target: string): boolean => {
  if (!Str.includes(target, "*")) {
    return file === target;
  }

  const star = Option.getOrUndefined(Str.indexOf(target, "*"));

  if (star === undefined) {
    return false;
  }

  const prefix = Str.slice(target, 0, star);
  const suffix = Str.slice(target, star + 1);

  return Str.startsWith(file, prefix) && Str.endsWith(file, suffix);
};

const verifyPackage = (packed: PackedPackage): number => {
  const files = Array.map(packed.files, (file) => file.path);

  if (!existsSync(packed.filename)) {
    throw new Error(`pnpm pack reported a missing tarball for ${packed.name}: ${packed.filename}`);
  }

  const exports = Record.toEntries(packed.manifest.exports);

  if (exports.length === 0) {
    throw new Error(`${packed.name} publishes no exports entries`);
  }

  for (const [subpath, target] of exports) {
    const conditions: ReadonlyArray<readonly [string, string]> = [
      ["types", target.types],
      ["default", target.default],
    ];

    for (const [condition, raw] of conditions) {
      const expected = normalizeTarget(raw);

      if (!Array.some(files, (file) => matchesTarget(file, expected))) {
        throw new Error(
          `${packed.name} export ${subpath} (${condition}) points to missing tarball file ${raw}`,
        );
      }
    }
  }

  return exports.length;
};

const tempDirectory = mkdtempSync(join(tmpdir(), "recipt-verify-pack-"));

try {
  const summaries: Array<string> = [];

  for (const packageName of PACKAGE_NAMES) {
    const packed = packPackage(packageName, tempDirectory);
    const count = verifyPackage(packed);

    summaries.push(`${packed.name}: ${count} exports resolved in tarball`);
  }

  console.log(Array.join(["verify:pack passed", ...summaries], "\n"));
} finally {
  rmSync(tempDirectory, { recursive: true, force: true });
}
