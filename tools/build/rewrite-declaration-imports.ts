// oxlint-disable effecttsgo/node-builtin-import -- standalone build CLI outside any Effect runtime

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Array from "effect/Array";
import * as Str from "effect/String";

const RELATIVE_TS_SPECIFIER = /(["'])(\.\.?\/[^"']*?)\.ts\1/gu;

function declarationFiles(directory: string): ReadonlyArray<string> {
  return Array.flatMap(readdirSync(directory, { withFileTypes: true }), (entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return declarationFiles(path);
    }

    return entry.isFile() && Str.endsWith(entry.name, ".d.ts") ? [path] : [];
  });
}

for (const directory of process.argv.slice(2)) {
  for (const file of declarationFiles(directory)) {
    const source = readFileSync(file, "utf8");
    const rewritten = Str.replace(source, RELATIVE_TS_SPECIFIER, "$1$2.js$1");

    if (rewritten !== source) {
      writeFileSync(file, rewritten);
    }
  }
}
