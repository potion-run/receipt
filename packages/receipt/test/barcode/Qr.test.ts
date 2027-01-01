import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Str from "effect/String";
import type { QrCapacityError } from "../../src/barcode/Error.ts";
import { getModule, type QrErrorCorrection, type QrMatrix } from "../../src/barcode/Model.ts";
import * as Qr from "../../src/barcode/Qr.ts";

const bitsToBytes = (bits: ReadonlyArray<number>): Array<number> => {
  const bytes = Array.from({ length: Math.ceil(bits.length / 8) }, () => 0);

  for (let index = 0; index < bits.length; index++) {
    const byteIndex = index >>> 3;
    const bit = bits[index] ?? 0;
    bytes[byteIndex] = (bytes[byteIndex] ?? 0) | (bit << (7 - (index & 7)));
  }

  return bytes;
};

const bitsOfLength = (length: number): Array<number> => Array.from({ length }, () => 0);

const hashModules = (modules: ReadonlyArray<boolean>): number => {
  let hash = 2166136261;

  for (const module of modules) {
    hash ^= module ? 1 : 0;
    hash = Math.imul(hash, 16777619) >>> 0;
  }

  return hash;
};

const runMatrix = (effect: Effect.Effect<QrMatrix, QrCapacityError>): QrMatrix =>
  Effect.runSync(effect);

const runError = (effect: Effect.Effect<QrMatrix, QrCapacityError>): QrCapacityError =>
  effect.pipe(Effect.flip, Effect.runSync);

const ecLevels: ReadonlyArray<QrErrorCorrection> = ["L", "M", "Q", "H"];

const makeSegment = (mode: Qr.QrSegmentMode, numChars: number, bitLength: number): Qr.QrSegment =>
  new Qr.QrSegment(mode, numChars, bitsOfLength(bitLength));

const addEccAndInterleaveReference = (
  data: ReadonlyArray<number>,
  version: number,
  ecl: QrErrorCorrection,
): Array<number> => {
  const numBlocks = Qr.NUM_ERROR_CORRECTION_BLOCKS[ecl][version] ?? 0;
  const blockEccLen = Qr.ECC_CODEWORDS_PER_BLOCK[ecl][version] ?? 0;
  const rawCodewords = Math.floor(Qr.getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const generator = Qr.reedSolomonComputeDivisor(blockEccLen);
  const blocks: Array<Array<number>> = [];

  let offset = 0;

  for (let i = 0; i < numBlocks; i++) {
    const block = Array.from({ length: shortBlockLen + 1 }, () => 0);
    const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);

    for (let j = 0; j < datLen; j++) {
      block[j] = data[offset + j] ?? 0;
    }

    const dat = data.slice(offset, offset + datLen);
    const remainder = Qr.reedSolomonComputeRemainder(dat, generator);
    const eccStart = shortBlockLen + 1 - blockEccLen;

    for (let j = 0; j < blockEccLen; j++) {
      block[eccStart + j] = remainder[j] ?? 0;
    }

    offset += datLen;
    blocks.push(block);
  }

  const result: Array<number> = [];

  for (let i = 0; i < shortBlockLen + 1; i++) {
    for (let j = 0; j < numBlocks; j++) {
      if (i !== shortBlockLen - blockEccLen || j >= numShortBlocks) {
        const value = blocks[j]?.[i];

        if (value !== undefined) {
          result.push(value);
        }
      }
    }
  }

  return result;
};

const nextRandom = (seed: number): number => (Math.imul(seed, 1664525) + 1013904223) >>> 0;

const kanjiCharBits: ReadonlyArray<number> = [
  0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1, 1, 1, 1, 1,
  0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0,
  0, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0, 1, 0, 0, 1,
  0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 0, 0,
  0, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1,
  0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1,
  0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1,
  0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1,
  1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0,
];

describe("QR primitive helpers", () => {
  it("appends bits to a bit buffer", () => {
    const first: Array<number> = [];
    Qr.appendBits(0, 0, first);
    expect(first.length).toBe(0);
    Qr.appendBits(1, 1, first);
    expect(first.length).toBe(1);
    expect(bitsToBytes(first)).toEqual([0x80]);
    Qr.appendBits(0, 1, first);
    expect(first.length).toBe(2);
    expect(bitsToBytes(first)).toEqual([0x80]);
    Qr.appendBits(5, 3, first);
    expect(first.length).toBe(5);
    expect(bitsToBytes(first)).toEqual([0xa8]);
    Qr.appendBits(6, 3, first);
    expect(first.length).toBe(8);
    expect(bitsToBytes(first)).toEqual([0xae]);

    const second: Array<number> = [];
    Qr.appendBits(16942, 16, second);
    expect(second.length).toBe(16);
    expect(bitsToBytes(second)).toEqual([0x42, 0x2e]);
    Qr.appendBits(10, 7, second);
    expect(second.length).toBe(23);
    expect(bitsToBytes(second)).toEqual([0x42, 0x2e, 0x14]);
    Qr.appendBits(15, 4, second);
    expect(second.length).toBe(27);
    expect(bitsToBytes(second)).toEqual([0x42, 0x2e, 0x15, 0xe0]);
    Qr.appendBits(26664, 15, second);
    expect(second.length).toBe(42);
    expect(bitsToBytes(second)).toEqual([0x42, 0x2e, 0x15, 0xfa, 0x0a, 0x00]);
  });

  it("computes interleaved ECC across all versions and levels", () => {
    for (let version = 1; version <= 40; version++) {
      for (let levelIndex = 0; levelIndex < ecLevels.length; levelIndex++) {
        const ecl = ecLevels[levelIndex] ?? "L";
        const dataLen = Qr.getNumDataCodewords(version, ecl);

        const data = Array.from(
          { length: dataLen },
          (_value, index) => (index * 37 + version * 11 + levelIndex * 13 + 17) % 256,
        );

        const expected = addEccAndInterleaveReference(data, version, ecl);
        const actual = Qr.addEccAndInterleave(data, version, ecl);
        expect(actual).toEqual(expected);
      }
    }
  });

  it("returns the number of data codewords", () => {
    const cases: ReadonlyArray<{ version: number; ecl: QrErrorCorrection; expected: number }> = [
      { version: 3, ecl: "M", expected: 44 },
      { version: 3, ecl: "Q", expected: 34 },
      { version: 3, ecl: "H", expected: 26 },
      { version: 6, ecl: "L", expected: 136 },
      { version: 7, ecl: "L", expected: 156 },
      { version: 9, ecl: "L", expected: 232 },
      { version: 9, ecl: "M", expected: 182 },
      { version: 12, ecl: "H", expected: 158 },
      { version: 15, ecl: "L", expected: 523 },
      { version: 16, ecl: "Q", expected: 325 },
      { version: 19, ecl: "H", expected: 341 },
      { version: 21, ecl: "L", expected: 932 },
      { version: 22, ecl: "L", expected: 1006 },
      { version: 22, ecl: "M", expected: 782 },
      { version: 22, ecl: "H", expected: 442 },
      { version: 24, ecl: "L", expected: 1174 },
      { version: 24, ecl: "H", expected: 514 },
      { version: 28, ecl: "L", expected: 1531 },
      { version: 30, ecl: "H", expected: 745 },
      { version: 32, ecl: "H", expected: 845 },
      { version: 33, ecl: "L", expected: 2071 },
      { version: 33, ecl: "H", expected: 901 },
      { version: 35, ecl: "L", expected: 2306 },
      { version: 35, ecl: "M", expected: 1812 },
      { version: 35, ecl: "Q", expected: 1286 },
      { version: 36, ecl: "H", expected: 1054 },
      { version: 37, ecl: "H", expected: 1096 },
      { version: 39, ecl: "M", expected: 2216 },
      { version: 40, ecl: "M", expected: 2334 },
    ];

    for (const testCase of cases) {
      expect(Qr.getNumDataCodewords(testCase.version, testCase.ecl)).toBe(testCase.expected);
    }
  });

  it("returns the number of raw data modules", () => {
    const cases: ReadonlyArray<readonly [number, number]> = [
      [1, 208],
      [2, 359],
      [3, 567],
      [6, 1383],
      [7, 1568],
      [12, 3728],
      [15, 5243],
      [18, 7211],
      [22, 10068],
      [26, 13652],
      [32, 19723],
      [37, 25568],
      [40, 29648],
    ];

    for (const [version, expected] of cases) {
      expect(Qr.getNumRawDataModules(version)).toBe(expected);
    }
  });

  it("computes Reed-Solomon divisors", () => {
    expect(Qr.reedSolomonComputeDivisor(1)).toEqual([0x01]);
    expect(Qr.reedSolomonComputeDivisor(2)).toEqual([0x03, 0x02]);
    expect(Qr.reedSolomonComputeDivisor(5)).toEqual([0x1f, 0xc6, 0x3f, 0x93, 0x74]);
    const divisor = Qr.reedSolomonComputeDivisor(30);
    expect(divisor[0]).toBe(0xd4);
    expect(divisor[1]).toBe(0xf6);
    expect(divisor[5]).toBe(0xc0);
    expect(divisor[12]).toBe(0x16);
    expect(divisor[13]).toBe(0xd9);
    expect(divisor[20]).toBe(0x12);
    expect(divisor[27]).toBe(0x6a);
    expect(divisor[29]).toBe(0x96);
  });

  it("computes Reed-Solomon remainders", () => {
    const emptyDivisor = Qr.reedSolomonComputeDivisor(3);
    expect(Qr.reedSolomonComputeRemainder([], emptyDivisor)).toEqual([0, 0, 0]);

    const smallDivisor = Qr.reedSolomonComputeDivisor(4);
    expect(Qr.reedSolomonComputeRemainder([0, 1], smallDivisor)).toEqual(smallDivisor);

    const vectorDivisor = Qr.reedSolomonComputeDivisor(5);
    expect(Qr.reedSolomonComputeRemainder([0x03, 0x3a, 0x60, 0x12, 0xc7], vectorDivisor)).toEqual([
      0xcb, 0x36, 0x16, 0xfa, 0x9d,
    ]);

    const longData = [
      0x38, 0x71, 0xdb, 0xf9, 0xd7, 0x28, 0xf6, 0x8e, 0xfe, 0x5e, 0xe6, 0x7d, 0x7d, 0xb2, 0xa5,
      0x58, 0xbc, 0x28, 0x23, 0x53, 0x14, 0xd5, 0x61, 0xc0, 0x20, 0x6c, 0xde, 0xde, 0xfc, 0x79,
      0xb0, 0x8b, 0x78, 0x6b, 0x49, 0xd0, 0x1a, 0xad, 0xf3, 0xef, 0x52, 0x7d, 0x9a,
    ];

    const longDivisor = Qr.reedSolomonComputeDivisor(30);
    const longRemainder = Qr.reedSolomonComputeRemainder(longData, longDivisor);
    expect(longRemainder[0]).toBe(0xce);
    expect(longRemainder[1]).toBe(0xf0);
    expect(longRemainder[2]).toBe(0x31);
    expect(longRemainder[3]).toBe(0xde);
    expect(longRemainder[8]).toBe(0xe1);
    expect(longRemainder[12]).toBe(0xca);
    expect(longRemainder[17]).toBe(0xe3);
    expect(longRemainder[19]).toBe(0x85);
    expect(longRemainder[20]).toBe(0x50);
    expect(longRemainder[24]).toBe(0xbe);
    expect(longRemainder[29]).toBe(0xb3);
  });

  it("multiplies Reed-Solomon field elements", () => {
    const cases: ReadonlyArray<readonly [number, number, number]> = [
      [0x00, 0x00, 0x00],
      [0x01, 0x01, 0x01],
      [0x02, 0x02, 0x04],
      [0x00, 0x6e, 0x00],
      [0xb2, 0xdd, 0xe6],
      [0x41, 0x11, 0x25],
      [0xb0, 0x1f, 0x11],
      [0x05, 0x75, 0xbc],
      [0x52, 0xb5, 0xae],
      [0xa8, 0x20, 0xa4],
      [0x0e, 0x44, 0x9f],
      [0xd4, 0x13, 0xa0],
      [0x31, 0x10, 0x37],
      [0x6c, 0x58, 0xcb],
      [0xb6, 0x75, 0x3e],
      [0xff, 0xff, 0xe2],
    ];

    for (const [x, y, expected] of cases) {
      expect(Qr.reedSolomonMultiply(x, y)).toBe(expected);
    }
  });

  it("initializes function modules for every version", () => {
    for (let version = 1; version <= 40; version++) {
      const grid = Qr.initializeFunctionModules(version);
      expect(grid.size).toBe(version * 4 + 17);
      let hasLight = false;
      let hasDark = false;

      for (const module of grid.modules) {
        if (module) {
          hasDark = true;
        } else {
          hasLight = true;
        }
      }

      expect(hasLight).toBe(true);
      expect(hasDark).toBe(true);
    }
  });

  it("returns alignment pattern positions", () => {
    const cases: ReadonlyArray<{ version: number; positions: ReadonlyArray<number> }> = [
      { version: 1, positions: [] },
      { version: 2, positions: [6, 18] },
      { version: 3, positions: [6, 22] },
      { version: 6, positions: [6, 34] },
      { version: 7, positions: [6, 22, 38] },
      { version: 8, positions: [6, 24, 42] },
      { version: 16, positions: [6, 26, 50, 74] },
      { version: 25, positions: [6, 32, 58, 84, 110] },
      { version: 32, positions: [6, 34, 60, 86, 112, 138] },
      { version: 33, positions: [6, 30, 58, 86, 114, 142] },
      { version: 39, positions: [6, 26, 54, 82, 110, 138, 166] },
      { version: 40, positions: [6, 30, 58, 86, 114, 142, 170] },
    ];

    for (const testCase of cases) {
      expect(Qr.getAlignmentPatternPositions(testCase.version)).toEqual(testCase.positions);
    }
  });

  it("gets and sets modules with bounds handling", () => {
    const grid = Qr.initializeFunctionModules(23);
    const size = grid.size;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        Qr.setModuleBounded(grid, x, y, false);
      }
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        expect(Qr.getModuleBounded(grid, x, y)).toBe(false);
      }
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        Qr.setModuleBounded(grid, x, y, true);
      }
    }

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        expect(Qr.getModuleBounded(grid, x, y)).toBe(true);
      }
    }

    Qr.setModuleUnbounded(grid, -1, -1, false);
    Qr.setModuleUnbounded(grid, -1, 0, false);
    Qr.setModuleUnbounded(grid, 0, -1, false);
    Qr.setModuleUnbounded(grid, size, 5, false);
    Qr.setModuleUnbounded(grid, 72, size, false);
    Qr.setModuleUnbounded(grid, size, size, false);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        expect(Qr.getModuleUnbounded(grid, x, y)).toBe(true);
      }
    }

    Qr.setModuleBounded(grid, 3, 8, false);
    Qr.setModuleBounded(grid, 61, 49, false);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const light = (x === 3 && y === 8) || (x === 61 && y === 49);
        expect(Qr.getModuleUnbounded(grid, x, y)).not.toBe(light);
      }
    }
  });

  it("gets and sets modules randomly within bounds", () => {
    const grid = Qr.initializeFunctionModules(1);
    const size = grid.size;
    const modules = grid.modules.slice();

    let seed = 123456789;

    for (let trial = 0; trial < 100000; trial++) {
      seed = nextRandom(seed);
      const x = (seed % (size * 2)) - Math.floor(size / 2);
      seed = nextRandom(seed);
      const y = (seed % (size * 2)) - Math.floor(size / 2);
      const inBounds = x >= 0 && x < size && y >= 0 && y < size;
      const oldColor = inBounds ? (modules[y * size + x] ?? false) : false;

      const boundedColor = inBounds ? Qr.getModuleBounded(grid, x, y) : oldColor;
      expect(boundedColor).toBe(oldColor);
      expect(Qr.getModuleUnbounded(grid, x, y)).toBe(oldColor);

      seed = nextRandom(seed);
      const newColor = seed % 2 === 0;

      if (inBounds) {
        modules[y * size + x] = newColor;
      }

      seed = nextRandom(seed);

      if (inBounds && seed % 2 === 0) {
        Qr.setModuleBounded(grid, x, y, newColor);
      } else {
        Qr.setModuleUnbounded(grid, x, y, newColor);
      }
    }
  });

  it("recognizes alphanumeric text", () => {
    const cases: ReadonlyArray<{ text: string; expected: boolean }> = [
      { text: "", expected: true },
      { text: "0", expected: true },
      { text: "A", expected: true },
      { text: "a", expected: false },
      { text: " ", expected: true },
      { text: ".", expected: true },
      { text: "*", expected: true },
      { text: ",", expected: false },
      { text: "|", expected: false },
      { text: "@", expected: false },
      { text: "XYZ", expected: true },
      { text: "XYZ!", expected: false },
      { text: "79068", expected: true },
      { text: "+123 ABC$", expected: true },
      { text: "\x01", expected: false },
      { text: "\x7f", expected: false },
      { text: "\x80", expected: false },
      { text: "\xc0", expected: false },
      { text: "\xff", expected: false },
    ];

    for (const testCase of cases) {
      expect(Qr.isAlphanumeric(testCase.text)).toBe(testCase.expected);
    }
  });

  it("recognizes numeric text", () => {
    const cases: ReadonlyArray<{ text: string; expected: boolean }> = [
      { text: "", expected: true },
      { text: "0", expected: true },
      { text: "A", expected: false },
      { text: "a", expected: false },
      { text: " ", expected: false },
      { text: ".", expected: false },
      { text: "*", expected: false },
      { text: ",", expected: false },
      { text: "|", expected: false },
      { text: "@", expected: false },
      { text: "XYZ", expected: false },
      { text: "XYZ!", expected: false },
      { text: "79068", expected: true },
      { text: "+123 ABC$", expected: false },
      { text: "\x01", expected: false },
      { text: "\x7f", expected: false },
      { text: "\x80", expected: false },
      { text: "\xc0", expected: false },
      { text: "\xff", expected: false },
    ];

    for (const testCase of cases) {
      expect(Qr.isNumeric(testCase.text)).toBe(testCase.expected);
    }
  });

  it("calculates segment bit lengths", () => {
    const maxSafe = Number.MAX_SAFE_INTEGER;

    const numericCases: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [1, 4],
      [2, 7],
      [3, 10],
      [4, 14],
      [5, 17],
      [6, 20],
      [1472, 4907],
      [2097, 6990],
      [5326, 17754],
      [9828, 32760],
      [9829, 32764],
      [9830, 32767],
      [9831, -1],
      [9832, -1],
      [12000, -1],
      [28453, -1],
      [Math.floor(maxSafe / 6), -1],
      [Math.floor(maxSafe / 3), -1],
      [Math.floor(maxSafe / 2), -1],
      [maxSafe, -1],
    ];

    const alphanumericCases: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [1, 6],
      [2, 11],
      [3, 17],
      [4, 22],
      [5, 28],
      [6, 33],
      [1472, 8096],
      [2097, 11534],
      [5326, 29293],
      [5955, 32753],
      [5956, 32758],
      [5957, 32764],
      [5958, -1],
      [5959, -1],
      [12000, -1],
      [28453, -1],
      [Math.floor(maxSafe / 10), -1],
      [Math.floor(maxSafe / 5), -1],
      [Math.floor(maxSafe / 2), -1],
      [maxSafe, -1],
    ];

    const byteCases: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [1, 8],
      [2, 16],
      [3, 24],
      [1472, 11776],
      [2097, 16776],
      [4094, 32752],
      [4095, 32760],
      [4096, -1],
      [4097, -1],
      [5957, -1],
      [12000, -1],
      [28453, -1],
      [Math.floor(maxSafe / 15), -1],
      [Math.floor(maxSafe / 12), -1],
      [Math.floor(maxSafe / 7), -1],
      [Math.floor(maxSafe / 3), -1],
      [maxSafe, -1],
    ];

    const kanjiCases: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [1, 13],
      [2, 26],
      [3, 39],
      [1472, 19136],
      [2097, 27261],
      [2519, 32747],
      [2520, 32760],
      [2521, -1],
      [5957, -1],
      [2522, -1],
      [12000, -1],
      [28453, -1],
      [Math.floor(maxSafe / 25), -1],
      [Math.floor(maxSafe / 20), -1],
      [Math.floor(maxSafe / 11), -1],
      [Math.floor(maxSafe / 4), -1],
      [Math.floor(maxSafe / 2), -1],
      [maxSafe, -1],
    ];

    const tables: ReadonlyArray<{
      mode: Qr.QrSegmentMode;
      cases: ReadonlyArray<readonly [number, number]>;
    }> = [
      { mode: Qr.Mode.NUMERIC, cases: numericCases },
      { mode: Qr.Mode.ALPHANUMERIC, cases: alphanumericCases },
      { mode: Qr.Mode.BYTE, cases: byteCases },
      { mode: Qr.Mode.KANJI, cases: kanjiCases },
    ];

    for (const table of tables) {
      for (const [numChars, expected] of table.cases) {
        expect(Qr.calcSegmentBitLength(table.mode, numChars)).toBe(expected);
      }
    }

    expect(Qr.calcSegmentBitLength(Qr.Mode.ECI, 0)).toBe(24);
  });

  it("makes byte segments", () => {
    const empty = Qr.QrSegment.bytes(new Uint8Array([]));
    expect(empty.mode).toBe(Qr.Mode.BYTE);
    expect(empty.numChars).toBe(0);
    expect(empty.bitData.length).toBe(0);

    const zero = Qr.QrSegment.bytes(new Uint8Array([0x00]));
    expect(zero.mode).toBe(Qr.Mode.BYTE);
    expect(zero.numChars).toBe(1);
    expect(zero.bitData.length).toBe(8);
    expect(bitsToBytes(zero.bitData)).toEqual([0x00]);

    const bom = Qr.QrSegment.bytes(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(bom.mode).toBe(Qr.Mode.BYTE);
    expect(bom.numChars).toBe(3);
    expect(bom.bitData.length).toBe(24);
    expect(bitsToBytes(bom.bitData)).toEqual([0xef, 0xbb, 0xbf]);
  });

  it("makes numeric segments", () => {
    const empty = Qr.QrSegment.numeric("");
    expect(empty.mode).toBe(Qr.Mode.NUMERIC);
    expect(empty.numChars).toBe(0);
    expect(empty.bitData.length).toBe(0);

    const nine = Qr.QrSegment.numeric("9");
    expect(nine.mode).toBe(Qr.Mode.NUMERIC);
    expect(nine.numChars).toBe(1);
    expect(nine.bitData.length).toBe(4);
    expect(bitsToBytes(nine.bitData)).toEqual([0x90]);

    const eightyOne = Qr.QrSegment.numeric("81");
    expect(eightyOne.numChars).toBe(2);
    expect(eightyOne.bitData.length).toBe(7);
    expect(bitsToBytes(eightyOne.bitData)).toEqual([0xa2]);

    const sixSevenThree = Qr.QrSegment.numeric("673");
    expect(sixSevenThree.numChars).toBe(3);
    expect(sixSevenThree.bitData.length).toBe(10);
    expect(bitsToBytes(sixSevenThree.bitData)).toEqual([0xa8, 0x40]);

    const pi = Qr.QrSegment.numeric("3141592653");
    expect(pi.numChars).toBe(10);
    expect(pi.bitData.length).toBe(34);
    expect(bitsToBytes(pi.bitData)).toEqual([0x4e, 0x89, 0xf4, 0x24, 0xc0]);
  });

  it("makes alphanumeric segments", () => {
    const empty = Qr.QrSegment.alphanumeric("");
    expect(empty.mode).toBe(Qr.Mode.ALPHANUMERIC);
    expect(empty.numChars).toBe(0);
    expect(empty.bitData.length).toBe(0);

    const a = Qr.QrSegment.alphanumeric("A");
    expect(a.mode).toBe(Qr.Mode.ALPHANUMERIC);
    expect(a.numChars).toBe(1);
    expect(a.bitData.length).toBe(6);
    expect(bitsToBytes(a.bitData)).toEqual([0x28]);

    const percentColon = Qr.QrSegment.alphanumeric("%:");
    expect(percentColon.numChars).toBe(2);
    expect(percentColon.bitData.length).toBe(11);
    expect(bitsToBytes(percentColon.bitData)).toEqual([0xdb, 0x40]);

    const qSpaceR = Qr.QrSegment.alphanumeric("Q R");
    expect(qSpaceR.numChars).toBe(3);
    expect(qSpaceR.bitData.length).toBe(17);
    expect(bitsToBytes(qSpaceR.bitData)).toEqual([0x96, 0xcd, 0x80]);
  });

  it("makes ECI segments", () => {
    const small = Qr.QrSegment.eci(127);
    expect(small.mode).toBe(Qr.Mode.ECI);
    expect(small.numChars).toBe(0);
    expect(small.bitData.length).toBe(8);
    expect(bitsToBytes(small.bitData)).toEqual([0x7f]);

    const medium = Qr.QrSegment.eci(10345);
    expect(medium.numChars).toBe(0);
    expect(medium.bitData.length).toBe(16);
    expect(bitsToBytes(medium.bitData)).toEqual([0xa8, 0x69]);

    const large = Qr.QrSegment.eci(999999);
    expect(large.numChars).toBe(0);
    expect(large.bitData.length).toBe(24);
    expect(bitsToBytes(large.bitData)).toEqual([0xcf, 0x42, 0x3f]);
  });

  it("selects segment modes from text", () => {
    expect(Qr.QrSegment.fromText("")).toEqual([]);
    expect(Qr.QrSegment.fromText("123")[0]?.mode).toBe(Qr.Mode.NUMERIC);
    expect(Qr.QrSegment.fromText("HELLO")[0]?.mode).toBe(Qr.Mode.ALPHANUMERIC);
    expect(Qr.QrSegment.fromText("hello")[0]?.mode).toBe(Qr.Mode.BYTE);
    expect(Qr.QrSegment.fromText("\u3053\u3093\u306b\u3061")[0]?.mode).toBe(Qr.Mode.BYTE);
  });

  it("calculates total segment bits", () => {
    expect(Qr.getTotalBits([], 1)).toBe(0);
    expect(Qr.getTotalBits([], 40)).toBe(0);

    const byteSegment = [makeSegment(Qr.Mode.BYTE, 3, 24)];
    expect(Qr.getTotalBits(byteSegment, 2)).toBe(36);
    expect(Qr.getTotalBits(byteSegment, 10)).toBe(44);
    expect(Qr.getTotalBits(byteSegment, 39)).toBe(44);

    const mixed = [
      makeSegment(Qr.Mode.ECI, 0, 8),
      makeSegment(Qr.Mode.NUMERIC, 7, 24),
      makeSegment(Qr.Mode.ALPHANUMERIC, 1, 6),
      makeSegment(Qr.Mode.KANJI, 4, 52),
    ];

    expect(Qr.getTotalBits(mixed, 9)).toBe(133);
    expect(Qr.getTotalBits(mixed, 21)).toBe(139);
    expect(Qr.getTotalBits(mixed, 27)).toBe(145);

    const longByte = [makeSegment(Qr.Mode.BYTE, 4093, 32744)];
    expect(Qr.getTotalBits(longByte, 1)).toBe(-1);
    expect(Qr.getTotalBits(longByte, 10)).toBe(32764);
    expect(Qr.getTotalBits(longByte, 27)).toBe(32764);

    const manyNumeric = [
      makeSegment(Qr.Mode.NUMERIC, 2047, 6824),
      makeSegment(Qr.Mode.NUMERIC, 2047, 6824),
      makeSegment(Qr.Mode.NUMERIC, 2047, 6824),
      makeSegment(Qr.Mode.NUMERIC, 2047, 6824),
      makeSegment(Qr.Mode.NUMERIC, 1617, 5390),
    ];

    expect(Qr.getTotalBits(manyNumeric, 1)).toBe(-1);
    expect(Qr.getTotalBits(manyNumeric, 10)).toBe(32766);
    expect(Qr.getTotalBits(manyNumeric, 27)).toBe(-1);

    const manyKanji = [
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.KANJI, 255, 3315),
      makeSegment(Qr.Mode.ALPHANUMERIC, 511, 2811),
    ];

    expect(Qr.getTotalBits(manyKanji, 9)).toBe(32767);
    expect(Qr.getTotalBits(manyKanji, 26)).toBe(-1);
    expect(Qr.getTotalBits(manyKanji, 40)).toBe(-1);
  });
});

describe("QR encoding", () => {
  const silver0 = "THE SQUARE ROOT OF 2 IS 1.";
  const silver1 = "41421356237309504880168872420969807856967187537694807317667973799";
  const golden0 = "Golden ratio \u03c6 = 1.";

  const golden1 =
    "6180339887498948482045868343656381177203091798057628621354486227052604628189024497072072041893911374";

  const golden2 = "......";

  const madoka =
    "\u300c\u9b54\u6cd5\u5c11\u5973\u307e\u3069\u304b\u2606\u30de\u30ae\u30ab\u300d\u3063\u3066\u3001\u3000\u0418\u0410\u0418\u3000\uff44\uff45\uff53\uff55\u3000\u03ba\u03b1\uff1f";

  const chinese =
    "\u7dad\u57fa\u767e\u79d1\uff08Wikipedia\uff0c\u8046\u807di/\u02ccw\u026ak\u1d7b\u02c8pi\u02d0di.\u0259/\uff09\u662f\u4e00\u500b\u81ea\u7531\u5167\u5bb9\u3001\u516c\u958b\u7de8\u8f2f\u4e14\u591a\u8a9e\u8a00\u7684\u7db2\u8def\u767e\u79d1\u5168\u66f8\u5354\u4f5c\u8a08\u756b";

  it("encodes output-demo text vectors", () => {
    const vectors: ReadonlyArray<{
      text: string;
      options: Qr.QrEncodeOptions;
      version: number;
      size: number;
      mask: number;
      errorCorrection: QrErrorCorrection;
      hash: number;
    }> = [
      {
        text: "Hello, world!",
        options: { errorCorrection: "L" },
        version: 1,
        size: 21,
        mask: 2,
        errorCorrection: "M",
        hash: 2507438235,
      },
      {
        text: "314159265358979323846264338327950288419716939937510",
        options: { errorCorrection: "M" },
        version: 2,
        size: 25,
        mask: 3,
        errorCorrection: "M",
        hash: 528545071,
      },
      {
        text: "DOLLAR-AMOUNT:$39.87 PERCENTAGE:100.00% OPERATIONS:+-*/",
        options: { errorCorrection: "H" },
        version: 5,
        size: 37,
        mask: 1,
        errorCorrection: "H",
        hash: 1829394111,
      },
      {
        text: "\u3053\u3093\u306b\u3061wa\u3001\u4e16\u754c\uff01 \u03b1\u03b2\u03b3\u03b4",
        options: { errorCorrection: "Q" },
        version: 4,
        size: 33,
        mask: 6,
        errorCorrection: "Q",
        hash: 2757891204,
      },
      {
        text:
          "Alice was beginning to get very tired of sitting by her sister on the bank, " +
          "and of having nothing to do: once or twice she had peeped into the book her sister was reading, " +
          "but it had no pictures or conversations in it, 'and what is the use of a book,' thought Alice " +
          "'without pictures or conversations?' So she was considering in her own mind (as well as she could, " +
          "for the hot day made her feel very sleepy and stupid), whether the pleasure of making a " +
          "daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly " +
          "a White Rabbit with pink eyes ran close by her.",
        options: { errorCorrection: "H" },
        version: 26,
        size: 121,
        mask: 2,
        errorCorrection: "H",
        hash: 3154167859,
      },
      {
        text: silver0 + silver1,
        options: { errorCorrection: "L" },
        version: 4,
        size: 33,
        mask: 0,
        errorCorrection: "L",
        hash: 2526247363,
      },
      {
        text: golden0 + golden1 + golden2,
        options: { errorCorrection: "L" },
        version: 6,
        size: 41,
        mask: 2,
        errorCorrection: "L",
        hash: 474276980,
      },
      {
        text: madoka,
        options: { errorCorrection: "L" },
        version: 5,
        size: 37,
        mask: 3,
        errorCorrection: "M",
        hash: 1965795223,
      },
    ];

    for (const vector of vectors) {
      const matrix = runMatrix(Qr.encodeText(vector.text, vector.options));
      expect(matrix.version).toBe(vector.version);
      expect(matrix.size).toBe(vector.size);
      expect(matrix.mask).toBe(vector.mask);
      expect(matrix.errorCorrection).toBe(vector.errorCorrection);
      expect(hashModules(matrix.modules)).toBe(vector.hash);
    }
  });

  it("encodes segmented output-demo vectors", () => {
    const silverMatrix = runMatrix(
      Qr.encodeSegments([Qr.QrSegment.alphanumeric(silver0), Qr.QrSegment.numeric(silver1)], {
        errorCorrection: "L",
      }),
    );

    expect(silverMatrix.version).toBe(3);
    expect(silverMatrix.size).toBe(29);
    expect(silverMatrix.mask).toBe(6);
    expect(silverMatrix.errorCorrection).toBe("L");
    expect(hashModules(silverMatrix.modules)).toBe(1917081085);

    const goldenMatrix = runMatrix(
      Qr.encodeSegments(
        [
          Qr.QrSegment.bytes(new TextEncoder().encode(golden0)),
          Qr.QrSegment.numeric(golden1),
          Qr.QrSegment.alphanumeric(golden2),
        ],
        { errorCorrection: "L" },
      ),
    );

    expect(goldenMatrix.version).toBe(4);
    expect(goldenMatrix.size).toBe(33);
    expect(goldenMatrix.mask).toBe(7);
    expect(goldenMatrix.errorCorrection).toBe("L");
    expect(hashModules(goldenMatrix.modules)).toBe(3164024812);

    const kanjiMatrix = runMatrix(
      Qr.encodeSegments(
        [new Qr.QrSegment(Qr.QrSegment.Mode.KANJI, kanjiCharBits.length / 13, kanjiCharBits)],
        { errorCorrection: "L" },
      ),
    );

    expect(kanjiMatrix.version).toBe(3);
    expect(kanjiMatrix.size).toBe(29);
    expect(kanjiMatrix.mask).toBe(7);
    expect(kanjiMatrix.errorCorrection).toBe("L");
    expect(hashModules(kanjiMatrix.modules)).toBe(1590505129);
  });

  it("selects explicit masks and automatic masks", () => {
    const url = "https://www.nayuki.io/";
    const auto = runMatrix(Qr.encodeText(url, { errorCorrection: "H" }));
    expect(auto.version).toBe(3);
    expect(auto.size).toBe(29);
    expect(auto.mask).toBe(4);
    expect(auto.errorCorrection).toBe("H");
    expect(hashModules(auto.modules)).toBe(2556777394);

    const explicitThree = runMatrix(Qr.encodeText(url, { errorCorrection: "H", mask: 3 }));
    expect(explicitThree.mask).toBe(3);
    expect(hashModules(explicitThree.modules)).toBe(3626051965);

    for (let mask = 0; mask < 8; mask++) {
      const forced = runMatrix(Qr.encodeText(url, { errorCorrection: "H", mask }));
      expect(forced.mask).toBe(mask);
      expect(forced.version).toBe(3);
      expect(forced.size).toBe(29);
    }

    const forcedAutoMask = runMatrix(Qr.encodeText(url, { errorCorrection: "H", mask: 4 }));
    expect(Equal.equals(forcedAutoMask, auto)).toBe(true);

    const chineseHashes: ReadonlyArray<readonly [number, number]> = [
      [0, 609533957],
      [1, 1568507934],
      [5, 2380120018],
      [7, 3673046931],
    ];

    for (const [mask, hash] of chineseHashes) {
      const matrix = runMatrix(Qr.encodeText(chinese, { errorCorrection: "M", mask }));
      expect(matrix.version).toBe(8);
      expect(matrix.size).toBe(49);
      expect(matrix.mask).toBe(mask);
      expect(matrix.errorCorrection).toBe("M");
      expect(hashModules(matrix.modules)).toBe(hash);
    }
  });

  it("encodes binary data and matches text byte mode", () => {
    const bytes = new TextEncoder().encode("hello world");
    const binary = runMatrix(Qr.encodeBinary(bytes));
    const text = runMatrix(Qr.encodeText("hello world"));
    expect(Equal.equals(binary, text)).toBe(true);

    const explicit = runMatrix(
      Qr.encodeSegments([Qr.QrSegment.bytes(bytes)], { errorCorrection: "M" }),
    );

    expect(Equal.equals(explicit, binary)).toBe(true);
  });

  it("maintains matrix invariants and determinism", () => {
    const first = runMatrix(Qr.encodeText("Hello, world!", { errorCorrection: "L" }));
    const second = runMatrix(Qr.encodeText("Hello, world!", { errorCorrection: "L" }));
    expect(Equal.equals(first, second)).toBe(true);
    expect(first.size).toBe(first.version * 4 + 17);
    expect(first.modules.length).toBe(first.size * first.size);
    expect(getModule(first, -1, 0)).toBe(false);
    expect(getModule(first, 0, -1)).toBe(false);
    expect(getModule(first, first.size, 0)).toBe(false);
    expect(getModule(first, 0, first.size)).toBe(false);

    const finderCenters: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [first.size - 7, 0],
      [0, first.size - 7],
    ];

    for (const [offsetX, offsetY] of finderCenters) {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const border = x === 0 || x === 6 || y === 0 || y === 6;
          const center = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          expect(getModule(first, offsetX + x, offsetY + y)).toBe(border || center);
        }
      }
    }

    for (let index = 8; index < first.size - 8; index++) {
      expect(getModule(first, index, 6)).toBe(index % 2 === 0);
      expect(getModule(first, 6, index)).toBe(index % 2 === 0);
    }
  });

  it("reports capacity and option errors", () => {
    const tooLong = runError(Qr.encodeText(Str.repeat("a", 3000)));
    expect(tooLong._tag).toBe("QrCapacityError");
    expect(tooLong.reason).toContain("Data too long");

    const tooManyBytes = runError(Qr.encodeBinary(new Uint8Array(4000)));
    expect(tooManyBytes._tag).toBe("QrCapacityError");
    expect(tooManyBytes.reason).toContain("Data too long");

    const tooLongForVersion = runError(
      Qr.encodeText(Str.repeat("Hello, world!", 5), { minVersion: 1, maxVersion: 1 }),
    );

    expect(tooLongForVersion._tag).toBe("QrCapacityError");
    expect(tooLongForVersion.reason).toContain("Data too long");

    const invalidMin = runError(Qr.encodeText("hi", { minVersion: 0 }));
    expect(invalidMin._tag).toBe("QrCapacityError");
    expect(invalidMin.reason).toContain("version range");

    const invalidMax = runError(Qr.encodeText("hi", { maxVersion: 41 }));
    expect(invalidMax._tag).toBe("QrCapacityError");
    expect(invalidMax.reason).toContain("version range");

    const inverted = runError(Qr.encodeText("hi", { minVersion: 5, maxVersion: 4 }));
    expect(inverted._tag).toBe("QrCapacityError");
    expect(inverted.reason).toContain("version range");

    const lowMask = runError(Qr.encodeText("hi", { mask: -2 }));
    expect(lowMask._tag).toBe("QrCapacityError");
    expect(lowMask.reason).toContain("mask");

    const highMask = runError(Qr.encodeText("hi", { mask: 8 }));
    expect(highMask._tag).toBe("QrCapacityError");
    expect(highMask.reason).toContain("mask");

    const fractionalMask = runError(Qr.encodeText("hi", { mask: 1.5 }));
    expect(fractionalMask._tag).toBe("QrCapacityError");
    expect(fractionalMask.reason).toContain("mask");
  });

  it("rejects invalid segment payloads", () => {
    expect(Qr.QrSegment.numeric("12a").valid).toBe(false);
    expect(Qr.QrSegment.alphanumeric("abc").valid).toBe(false);
    expect(Qr.QrSegment.bytes(new Uint8Array([1, 2, 3])).valid).toBe(true);
    expect(Qr.QrSegment.bytes([256]).valid).toBe(false);
    expect(Qr.QrSegment.eci(1_000_000).valid).toBe(false);

    const invalidNumeric = runError(Qr.encodeSegments([Qr.QrSegment.numeric("12a")]));
    expect(invalidNumeric._tag).toBe("QrCapacityError");
    expect(invalidNumeric.reason).toContain("invalid");
  });
});
