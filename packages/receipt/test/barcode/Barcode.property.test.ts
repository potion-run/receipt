import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as CheckDigit from "../../src/barcode/CheckDigit.ts";
import * as Code128 from "../../src/barcode/Code128.ts";
import * as Package from "../../src/barcode/index.ts";
import * as Model from "../../src/barcode/Model.ts";
import * as Qr from "../../src/barcode/Qr.ts";
import * as Render from "../../src/barcode/Render.ts";

const digitArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.schema(
  Schema.Literals(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]),
);

const gtinPrefixArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.flatMap(
  Arbitrary.schema(Schema.Literals([7, 11, 12, 13])),
  (length) =>
    Arbitrary.map(
      Arbitrary.array(digitArbitrary, { minLength: length, maxLength: length }),
      (chars) => Array.join(chars, ""),
    ),
);

const flipCaseArbitrary: Arbitrary.Arbitrary<readonly [string, string]> = Arbitrary.flatMap(
  gtinPrefixArbitrary,
  (prefix) => {
    const ensured = CheckDigit.ensureGtinCheckDigit(prefix);

    return Arbitrary.map(
      Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: ensured.length - 1 })),
      ),
      (index) => {
        const current = ensured[index] ?? "0";
        const replacement = String((Number.parseInt(current, 10) + 1) % 10);
        const flipped = `${Str.slice(ensured, 0, index)}${replacement}${Str.slice(ensured, index + 1)}`;

        return [ensured, flipped] as const;
      },
    );
  },
);

const printableAsciiArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 32, maximum: 126 }))),
    { minLength: 1, maxLength: 24 },
  ),
  (codes) =>
    Array.join(
      Array.map(codes, (code) => String.fromCharCode(code)),
      "",
    ),
);

const qrTextArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.map(
  Arbitrary.array(
    Arbitrary.schema(Schema.Literals(["A", "b", "1", "-", " ", ":", "/", ".", "?", "="])),
    {
      minLength: 1,
      maxLength: 24,
    },
  ),
  (chars) => Array.join(chars, ""),
);

const qrErrorCorrectionArbitrary: Arbitrary.Arbitrary<Model.QrErrorCorrection> = Arbitrary.schema(
  Schema.Literals(["L", "M", "Q", "H"]),
);

const qrCaseArbitrary: Arbitrary.Arbitrary<readonly [string, Model.QrErrorCorrection]> =
  Arbitrary.all([qrTextArbitrary, qrErrorCorrectionArbitrary]);

const finderRows: ReadonlyArray<string> = [
  "1111111",
  "1000001",
  "1011101",
  "1011101",
  "1011101",
  "1000001",
  "1111111",
];

const hasFinderAt = (matrix: Model.QrMatrix, originX: number, originY: number): boolean =>
  Array.every(finderRows, (row, dy) =>
    Array.every(
      Array.fromIterable(row),
      (cell, dx) => Model.getModule(matrix, originX + dx, originY + dy) === (cell === "1"),
    ),
  );

const timingPositions = (matrix: Model.QrMatrix): ReadonlyArray<number> => {
  const alignment = Qr.getAlignmentPatternPositions(matrix.version);

  return Array.filter(Array.range(8, matrix.size - 9), (value) =>
    Array.every(alignment, (position) => Math.abs(value - position) > 2),
  );
};

const hasTimingPatterns = (matrix: Model.QrMatrix): boolean =>
  Array.every(timingPositions(matrix), (value) => {
    const expected = value % 2 === 0;

    return (
      Model.getModule(matrix, value, 6) === expected &&
      Model.getModule(matrix, 6, value) === expected
    );
  });

describe("barcode property invariants", () => {
  it.prop(
    "round-trips GTIN check digits",
    { prefix: gtinPrefixArbitrary },
    ({ prefix }) => CheckDigit.verifyGtinCheckDigit(CheckDigit.ensureGtinCheckDigit(prefix)),
    { arbitrary: { runs: 40, seed: "recipt-barcode" } },
  );

  it.prop(
    "invalidates single-digit flips",
    { value: flipCaseArbitrary },
    ({ value: [value, flipped] }) => {
      const valid = CheckDigit.verifyGtinCheckDigit(value);
      const invalidated = !CheckDigit.verifyGtinCheckDigit(flipped);

      return valid && invalidated;
    },
    { arbitrary: { runs: 40, seed: "recipt-barcode" } },
  );

  it.effect.prop(
    "keeps Code128 auto encoding no longer than explicit Code128B",
    { value: printableAsciiArbitrary },
    ({ value }) =>
      Effect.gen(function* () {
        const auto = yield* Code128.encode(value);
        const explicit = yield* Code128.encode(value, { mode: "B" });

        return auto.bits.length <= explicit.bits.length;
      }),
    { arbitrary: { runs: 40, seed: "recipt-barcode" } },
  );

  it.effect.prop(
    "preserves QR matrix invariants and raster byte length",
    { value: qrCaseArbitrary },
    ({ value: [text, errorCorrection] }) =>
      Effect.gen(function* () {
        const options = { errorCorrection };
        const matrix = yield* Qr.encodeText(text, options);
        const again = yield* Qr.encodeText(text, options);
        const raster = Render.qrMatrixToRaster(matrix);

        const finderOk =
          hasFinderAt(matrix, 0, 0) &&
          hasFinderAt(matrix, matrix.size - 7, 0) &&
          hasFinderAt(matrix, 0, matrix.size - 7);

        const timingOk = hasTimingPatterns(matrix);

        return (
          matrix.size === matrix.version * 4 + 17 &&
          finderOk &&
          timingOk &&
          Equal.equals(matrix, again) &&
          raster.data.length === Math.ceil(raster.width / 8) * raster.height
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-barcode" } },
  );

  it("exposes barcode modules through the barrel", () => {
    expect(Package.Error.InvalidCheckDigitError).toBeDefined();
    expect(Package.Model.getModule).toBe(Model.getModule);
    expect(Package.CheckDigit.computeGtinCheckDigit).toBe(CheckDigit.computeGtinCheckDigit);
    expect(Package.Qr.encodeText).toBe(Qr.encodeText);
    expect(Package.Code128.encode).toBe(Code128.encode);
    expect(Package.Code39.encode).toBeDefined();
    expect(Package.Ean13.encode).toBeDefined();
    expect(Package.Ean8.encode).toBeDefined();
    expect(Package.UpcA.encodeUpcE).toBeDefined();
    expect(Package.Itf14.encode).toBeDefined();
    expect(Package.Render.qrMatrixToSvgPath).toBe(Render.qrMatrixToSvgPath);
  });

  it.effect("renders bit runs and QR matrices through the Render helpers", () =>
    Effect.gen(function* () {
      const bitRun = yield* Code128.encode("ABC-123");

      const raster = Render.bitRunToRaster(bitRun, {
        moduleWidth: 2,
        height: 10,
        quietZone: 4,
      });

      const svg = Render.bitRunToSvgPath(bitRun, { moduleWidth: 2, height: 40, quietZone: 4 });
      const matrix = yield* Qr.encodeText("HELLO");
      const qrSvg = Render.qrMatrixToSvgPath(matrix, { moduleSize: 4, quietZone: 4 });
      const halfBlocks = Render.qrMatrixToHalfBlocks(matrix);

      expect(raster.data.length).toBe(Math.ceil(raster.width / 8) * raster.height);
      expect(svg.width).toBe((bitRun.bits.length + 8) * 2);
      expect(svg.height).toBe(40);
      expect(svg.path).toContain("M ");
      expect(qrSvg.width).toBe((matrix.size + 8) * 4);
      expect(qrSvg.height).toBe(qrSvg.width);
      expect(qrSvg.path).toContain("M ");
      expect(halfBlocks.length).toBe(Math.ceil((matrix.size + 8) / 2));
    }),
  );
});
