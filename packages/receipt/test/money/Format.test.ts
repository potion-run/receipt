// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
// SAFETY: @effect-diagnostics nodeBuiltinImport:off - the tree-shaking test invokes the installed Vite CLI outside an Effect runtime to inspect the bundled module graph
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { JPY } from "../../src/money/currencies/JPY.ts";
import { KWD } from "../../src/money/currencies/KWD.ts";
import { MGA } from "../../src/money/currencies/MGA.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Currency from "../../src/money/Currency.ts";
import * as Format from "../../src/money/Format.ts";
import * as Money from "../../src/money/Money.ts";

const makeMoney = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
  scale: number = currency.exponent,
): Money.Money<C> => Effect.runSync(Money.make(currency, amount, scale));

const usd = makeMoney(USD, 1050n);

const kwd = makeMoney(KWD, 1234n);

const jpy = makeMoney(JPY, 100n);

const mga = makeMoney(MGA, 13n);

const SourceMapSchema = Schema.Struct({
  sources: Schema.Array(Schema.String),
});

describe("Format", () => {
  it("formats en-US currency amounts with grouping and currency exponent", () => {
    expect(Format.format(usd, "en-US")).toBe("$10.50");
    expect(Format.format(makeMoney(USD, 123456789n), "en-US")).toBe("$1,234,567.89");
    expect(Format.format(makeMoney(USD, -1050n), "en-US")).toBe("-$10.50");
  });

  it("formats de-DE currency amounts with locale separators and symbol placement", () => {
    expect(Format.format(usd, "de-DE")).toBe("10,50\u00a0$");
  });

  it("formats ja-JP zero-decimal currency amounts", () => {
    expect(Format.format(jpy, "ja-JP")).toBe("\uffe5100");
  });

  it("formats ar-KW three-decimal KWD amounts", () => {
    expect(Format.format(kwd, "ar-KW")).toBe(
      "\u200f\u0661\u066b\u0662\u0663\u0664\u00a0\u062f.\u0643.\u200f",
    );
    expect(Format.format(kwd, "en-US")).toBe("KWD\u00a01.234");
  });

  it("formats non-decimal base currencies by converting through their base and scale", () => {
    expect(Format.format(mga, "en-US")).toBe("MGA\u00a02.6");
    expect(Format.format(mga, "de-DE")).toBe("2,6\u00a0MGA");
    expect(Format.format(makeMoney(MGA, 26n, 2), "en-US")).toBe("MGA\u00a01.04");
    expect(Format.format(makeMoney(Currency.make("MGA", 5n, 1), -13n, 1), "en-US")).toBe(
      "-MGA\u00a02.6",
    );
  });

  it("honors scales above and below the currency exponent", () => {
    expect(Format.format(makeMoney(USD, 1055n, 3), "en-US")).toBe("$1.055");
    expect(Format.format(makeMoney(USD, 105n, 1), "en-US")).toBe("$10.50");
    expect(Format.format(makeMoney(USD, 5n, 0), "en-US")).toBe("$5.00");
  });

  it("forwards compatible Intl.NumberFormat options", () => {
    expect(Format.format(usd, "en-US", { useGrouping: false })).toBe("$10.50");
    expect(Format.format(makeMoney(USD, 123456n), "en-US", { useGrouping: false })).toBe(
      "$1234.56",
    );
    expect(Format.format(usd, "en-US", { currencyDisplay: "code" })).toBe("USD\u00a010.50");
    expect(Format.format(makeMoney(USD, -1050n), "en-US", { currencySign: "accounting" })).toBe(
      "($10.50)",
    );
  });

  it("clamps default minimum fraction digits against explicit maximum and conflicting options", () => {
    expect(Format.format(usd, "en-US", { maximumFractionDigits: 0 })).toBe("$11");
    expect(Format.format(makeMoney(USD, 10550n, 3), "en-US", { maximumFractionDigits: 1 })).toBe(
      "$10.6",
    );
    expect(
      Format.format(usd, "en-US", { minimumFractionDigits: 3, maximumFractionDigits: 1 }),
    ).toBe("$10.5");
    expect(
      Format.format(usd, "en-US", { minimumFractionDigits: 1, maximumFractionDigits: 3 }),
    ).toBe("$10.5");
  });
});

describe("Format tree-shaking", () => {
  it.effect("retains only USD and money internals when importing Money and USD", () =>
    Effect.gen(function* () {
      const root = fileURLToPath(new URL("../../../..", import.meta.url));
      const vite = join(root, "node_modules", ".bin", "vite");
      const entry = fileURLToPath(new URL("./fixtures/tree-shake.ts", import.meta.url));
      const outDir = mkdtempSync(join(tmpdir(), "recipt-money-tree-shake-"));

      try {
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

        const sourceMap = yield* Schema.decodeEffect(Schema.fromJsonString(SourceMapSchema))(
          readFileSync(join(outDir, "tree-shake.js.map"), "utf8"),
        );

        const sources = sourceMap.sources;

        const currencySources = Array.filter(sources, (source) =>
          Str.includes(source, "/packages/receipt/src/money/currencies/"),
        );

        expect(
          Array.some(sources, (source) =>
            Str.endsWith(source, "/packages/receipt/src/money/Money.ts"),
          ),
        ).toBe(true);
        expect(
          Array.some(sources, (source) =>
            Str.endsWith(source, "/packages/receipt/src/money/currencies/USD.ts"),
          ),
        ).toBe(true);
        expect(Array.map(currencySources, (source) => Str.split(source, "/").at(-1))).toEqual([
          "USD.ts",
        ]);
        expect(
          Array.some(sources, (source) =>
            Str.endsWith(source, "/packages/receipt/src/money/Format.ts"),
          ),
        ).toBe(false);
        expect(
          Array.some(sources, (source) =>
            /\/packages\/receipt\/src\/(units|presets|printer|persistence)\//u.test(source),
          ),
        ).toBe(false);
        expect(
          Array.some(sources, (source) =>
            /\/packages\/receipt\/src\/[A-Z][^/]+\.ts$/u.test(source),
          ),
        ).toBe(false);
      } finally {
        rmSync(outDir, { recursive: true, force: true });
      }
    }),
  );
});
