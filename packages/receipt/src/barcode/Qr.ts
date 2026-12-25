import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { QrCapacityError } from "./Error.ts";
import { QrMatrix, type QrErrorCorrection } from "./Model.ts";

const MIN_VERSION = 1;

const MAX_VERSION = 40;

const MAX_SEGMENT_BITS = 32767;

const PENALTY_N1 = 3;

const PENALTY_N2 = 3;

const PENALTY_N3 = 40;

const PENALTY_N4 = 10;

const ECC_FORMAT_BITS: Record<QrErrorCorrection, number> = {
  L: 1,
  M: 0,
  Q: 3,
  H: 2,
};

export const ECC_CODEWORDS_PER_BLOCK: Record<QrErrorCorrection, ReadonlyArray<number>> = {
  L: [
    -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30,
    30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  M: [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
  Q: [
    -1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30,
    30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  H: [
    -1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
};

export const NUM_ERROR_CORRECTION_BLOCKS: Record<QrErrorCorrection, ReadonlyArray<number>> = {
  L: [
    -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14,
    15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25,
  ],
  M: [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23,
    25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  Q: [
    -1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34,
    34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  H: [
    -1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35,
    37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
  ],
};

const ALPHANUMERIC_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

const BOOST_LEVELS: ReadonlyArray<QrErrorCorrection> = ["M", "Q", "H"];

export type QrSegmentModeKind = "numeric" | "alphanumeric" | "byte" | "kanji" | "eci";

export interface QrSegmentMode {
  readonly kind: QrSegmentModeKind;
  readonly modeBits: number;
  readonly numCharCountBits: (version: number) => number;
}

const makeMode = (
  kind: QrSegmentModeKind,
  modeBits: number,
  numBitsCharCount: ReadonlyArray<number>,
): QrSegmentMode => ({
  kind,
  modeBits,
  numCharCountBits: (version: number): number =>
    numBitsCharCount[Math.floor((version + 7) / 17)] ?? 0,
});

export const Mode = {
  NUMERIC: makeMode("numeric", 0x1, [10, 12, 14]),
  ALPHANUMERIC: makeMode("alphanumeric", 0x2, [9, 11, 13]),
  BYTE: makeMode("byte", 0x4, [8, 16, 16]),
  KANJI: makeMode("kanji", 0x8, [8, 10, 12]),
  ECI: makeMode("eci", 0x7, [0, 0, 0]),
};

export const appendBits = (val: number, len: number, bb: Array<number>): void => {
  if (len < 0 || len > 31 || val < 0 || val >>> len !== 0) {
    return;
  }

  for (let i = len - 1; i >= 0; i--) {
    bb.push((val >>> i) & 1);
  }
};

const getBit = (x: number, i: number): boolean => ((x >>> i) & 1) !== 0;

export const isNumeric = (text: string): boolean => {
  for (const char of text) {
    if (char < "0" || char > "9") {
      return false;
    }
  }

  return true;
};

export const isAlphanumeric = (text: string): boolean => {
  for (const char of text) {
    if (!Str.includes(ALPHANUMERIC_CHARSET, char)) {
      return false;
    }
  }

  return true;
};

const alphanumericValue = (char: string): number => {
  let index = 0;

  for (const candidate of ALPHANUMERIC_CHARSET) {
    if (candidate === char) {
      return index;
    }

    index++;
  }

  return 0;
};

export const calcSegmentBitLength = (mode: QrSegmentMode, numChars: number): number => {
  if (!Number.isInteger(numChars) || numChars < 0 || numChars > MAX_SEGMENT_BITS) {
    return -1;
  }

  switch (mode.kind) {
    case "numeric": {
      const result = Math.floor((numChars * 10 + 2) / 3);

      return result > MAX_SEGMENT_BITS ? -1 : result;
    }

    case "alphanumeric": {
      const result = Math.floor((numChars * 11 + 1) / 2);

      return result > MAX_SEGMENT_BITS ? -1 : result;
    }

    case "byte": {
      const result = numChars * 8;

      return result > MAX_SEGMENT_BITS ? -1 : result;
    }

    case "kanji": {
      const result = numChars * 13;

      return result > MAX_SEGMENT_BITS ? -1 : result;
    }

    case "eci":
      return numChars === 0 ? 24 : -1;
  }
};

const copyBitData = (bitData: ReadonlyArray<number>): Array<number> => [...bitData];

const segment = (
  mode: QrSegmentMode,
  numChars: number,
  bitData: ReadonlyArray<number>,
  valid: boolean,
): QrSegment =>
  new QrSegment(mode, numChars, bitData, valid && Number.isInteger(numChars) && numChars >= 0);

export class QrSegment {
  readonly mode: QrSegmentMode;
  readonly numChars: number;
  readonly bitData: ReadonlyArray<number>;
  readonly valid: boolean;

  static readonly Mode = Mode;

  constructor(
    mode: QrSegmentMode,
    numChars: number,
    bitData: ReadonlyArray<number>,
    valid: boolean = true,
  ) {
    this.mode = mode;
    this.numChars = numChars;
    this.bitData = copyBitData(bitData);
    this.valid = valid && Number.isInteger(numChars) && numChars >= 0;
  }

  getData(): Array<number> {
    return copyBitData(this.bitData);
  }

  static numeric(digits: string): QrSegment {
    const bb: Array<number> = [];

    if (!isNumeric(digits)) {
      return segment(Mode.NUMERIC, digits.length, bb, false);
    }

    let index = 0;

    while (index < digits.length) {
      const size = Math.min(digits.length - index, 3);
      const value = Number.parseInt(Str.slice(digits, index, index + size), 10);
      appendBits(value, size * 3 + 1, bb);
      index += size;
    }

    return segment(Mode.NUMERIC, digits.length, bb, true);
  }

  static alphanumeric(text: string): QrSegment {
    const bb: Array<number> = [];

    if (!isAlphanumeric(text)) {
      return segment(Mode.ALPHANUMERIC, text.length, bb, false);
    }

    let index = 0;

    while (index + 2 <= text.length) {
      const left = alphanumericValue(text[index] ?? "");
      const right = alphanumericValue(text[index + 1] ?? "");
      appendBits(left * 45 + right, 11, bb);
      index += 2;
    }

    if (index < text.length) {
      appendBits(alphanumericValue(text[index] ?? ""), 6, bb);
    }

    return segment(Mode.ALPHANUMERIC, text.length, bb, true);
  }

  static bytes(data: Uint8Array | ReadonlyArray<number>): QrSegment {
    const bb: Array<number> = [];

    for (const byte of data) {
      if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
        return segment(Mode.BYTE, data.length, [], false);
      }

      appendBits(byte, 8, bb);
    }

    return segment(Mode.BYTE, data.length, bb, true);
  }

  static eci(assignVal: number): QrSegment {
    const bb: Array<number> = [];

    if (!Number.isInteger(assignVal) || assignVal < 0 || assignVal >= 1_000_000) {
      return segment(Mode.ECI, 0, bb, false);
    }

    if (assignVal < 1 << 7) {
      appendBits(assignVal, 8, bb);
    } else if (assignVal < 1 << 14) {
      appendBits(0b10, 2, bb);
      appendBits(assignVal, 14, bb);
    } else {
      appendBits(0b110, 3, bb);
      appendBits(assignVal, 21, bb);
    }

    return segment(Mode.ECI, 0, bb, true);
  }

  static fromText(text: string): ReadonlyArray<QrSegment> {
    if (text === "") {
      return [];
    }

    if (isNumeric(text)) {
      return [QrSegment.numeric(text)];
    }

    if (isAlphanumeric(text)) {
      return [QrSegment.alphanumeric(text)];
    }

    const encoder = new TextEncoder();

    return [QrSegment.bytes(encoder.encode(text))];
  }
}

export const getTotalBits = (segments: ReadonlyArray<QrSegment>, version: number): number => {
  let result = 0;

  for (const seg of segments) {
    const ccbits = seg.mode.numCharCountBits(version);

    if (seg.numChars >= 1 << ccbits) {
      return -1;
    }

    result += 4 + ccbits + seg.bitData.length;

    if (result > MAX_SEGMENT_BITS) {
      return -1;
    }
  }

  return result;
};

export const getNumRawDataModules = (ver: number): number => {
  if (ver < MIN_VERSION || ver > MAX_VERSION) {
    return 0;
  }

  let result = (16 * ver + 128) * ver + 64;

  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;

    if (ver >= 7) {
      result -= 36;
    }
  }

  return result;
};

export const getNumDataCodewords = (ver: number, ecl: QrErrorCorrection): number => {
  if (ver < MIN_VERSION || ver > MAX_VERSION) {
    return 0;
  }

  const eccPerBlock = ECC_CODEWORDS_PER_BLOCK[ecl][ver] ?? 0;
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl][ver] ?? 0;

  return Math.floor(getNumRawDataModules(ver) / 8) - eccPerBlock * numBlocks;
};

export const reedSolomonMultiply = (x: number, y: number): number => {
  let z = 0;

  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }

  return z;
};

export const reedSolomonComputeDivisor = (degree: number): Array<number> => {
  if (degree < 1 || degree > 255) {
    return [];
  }

  const result = Array.from({ length: degree }, () => 0);
  result[degree - 1] = 1;

  let root = 1;

  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      const current = result[j] ?? 0;
      const next = j + 1 < result.length ? (result[j + 1] ?? 0) : 0;
      result[j] = reedSolomonMultiply(current, root) ^ next;
    }

    root = reedSolomonMultiply(root, 0x02);
  }

  return result;
};

export const reedSolomonComputeRemainder = (
  data: ReadonlyArray<number>,
  divisor: ReadonlyArray<number>,
): Array<number> => {
  const result = Array.from({ length: divisor.length }, () => 0);

  for (const byte of data) {
    const factor = byte ^ (result[0] ?? 0);
    result.shift();
    result.push(0);

    for (let index = 0; index < divisor.length; index++) {
      result[index] = (result[index] ?? 0) ^ reedSolomonMultiply(divisor[index] ?? 0, factor);
    }
  }

  return result;
};

export const addEccAndInterleave = (
  data: ReadonlyArray<number>,
  version: number,
  ecl: QrErrorCorrection,
): Array<number> => {
  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl][version] ?? 0;
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl][version] ?? 0;
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - (rawCodewords % numBlocks);
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const rsDiv = reedSolomonComputeDivisor(blockEccLen);
  const blocks: Array<Array<number>> = [];

  let offset = 0;

  for (let i = 0; i < numBlocks; i++) {
    const extra = i < numShortBlocks ? 0 : 1;
    const dat = data.slice(offset, offset + shortBlockLen - blockEccLen + extra);
    offset += dat.length;
    const ecc = reedSolomonComputeRemainder(dat, rsDiv);

    if (i < numShortBlocks) {
      dat.push(0);
    }

    blocks.push(dat.concat(ecc));
  }

  const result: Array<number> = [];
  const blockLength = blocks[0]?.length ?? 0;

  for (let i = 0; i < blockLength; i++) {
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

export const getAlignmentPatternPositions = (version: number): Array<number> => {
  if (version < 2 || version > MAX_VERSION) {
    return [];
  }

  const numAlign = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (numAlign * 2 - 2)) * 2;
  const result: Array<number> = [6];
  let pos = size - 7;

  while (result.length < numAlign) {
    result.splice(1, 0, pos);
    pos -= step;
  }

  return result;
};

export interface QrGrid {
  readonly version: number;
  readonly size: number;
  readonly errorCorrection: QrErrorCorrection;
  readonly modules: Array<boolean>;
  readonly isFunction: Array<boolean>;
}

const createGrid = (version: number, errorCorrection: QrErrorCorrection): QrGrid => {
  const size = version * 4 + 17;
  const count = size * size;

  return {
    version,
    size,
    errorCorrection,
    modules: Array.from({ length: count }, () => false),
    isFunction: Array.from({ length: count }, () => false),
  };
};

export const getModuleBounded = (grid: QrGrid, x: number, y: number): boolean =>
  grid.modules[y * grid.size + x] ?? false;

export const getModuleUnbounded = (grid: QrGrid, x: number, y: number): boolean => {
  if (x < 0 || y < 0 || x >= grid.size || y >= grid.size) {
    return false;
  }

  return getModuleBounded(grid, x, y);
};

export const setModuleBounded = (grid: QrGrid, x: number, y: number, isDark: boolean): void => {
  if (x < 0 || y < 0 || x >= grid.size || y >= grid.size) {
    return;
  }

  grid.modules[y * grid.size + x] = isDark;
};

export const setModuleUnbounded = (grid: QrGrid, x: number, y: number, isDark: boolean): void => {
  setModuleBounded(grid, x, y, isDark);
};

const setFunctionModule = (grid: QrGrid, x: number, y: number, isDark: boolean): void => {
  if (x < 0 || y < 0 || x >= grid.size || y >= grid.size) {
    return;
  }

  const index = y * grid.size + x;
  grid.modules[index] = isDark;
  grid.isFunction[index] = true;
};

const drawTimingPatterns = (grid: QrGrid): void => {
  for (let i = 0; i < grid.size; i++) {
    const isDark = i % 2 === 0;
    setFunctionModule(grid, 6, i, isDark);
    setFunctionModule(grid, i, 6, isDark);
  }
};

const drawFinderPattern = (grid: QrGrid, centerX: number, centerY: number): void => {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFunctionModule(grid, centerX + dx, centerY + dy, dist !== 2 && dist !== 4);
    }
  }
};

const drawFinderPatterns = (grid: QrGrid): void => {
  drawFinderPattern(grid, 3, 3);
  drawFinderPattern(grid, grid.size - 4, 3);
  drawFinderPattern(grid, 3, grid.size - 4);
};

const isFinderCorner = (row: number, column: number, count: number): boolean =>
  (row === 0 && column === 0) ||
  (row === 0 && column === count - 1) ||
  (row === count - 1 && column === 0);

const drawAlignmentPattern = (grid: QrGrid, centerX: number, centerY: number): void => {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFunctionModule(grid, centerX + dx, centerY + dy, dist !== 1);
    }
  }
};

const drawAlignmentPatterns = (grid: QrGrid): void => {
  const positions = getAlignmentPatternPositions(grid.version);
  const count = positions.length;

  for (let rowIndex = 0; rowIndex < count; rowIndex++) {
    const column = positions[rowIndex] ?? 0;

    for (let columnIndex = 0; columnIndex < count; columnIndex++) {
      const row = positions[columnIndex] ?? 0;

      if (!isFinderCorner(rowIndex, columnIndex, count)) {
        drawAlignmentPattern(grid, column, row);
      }
    }
  }
};

const drawFormatBits = (grid: QrGrid, mask: number): void => {
  const data = (ECC_FORMAT_BITS[grid.errorCorrection] << 3) | mask;
  let rem = data;

  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }

  const bits = ((data << 10) | rem) ^ 0x5412;

  for (let i = 0; i <= 5; i++) {
    setFunctionModule(grid, 8, i, getBit(bits, i));
  }

  setFunctionModule(grid, 8, 7, getBit(bits, 6));
  setFunctionModule(grid, 8, 8, getBit(bits, 7));
  setFunctionModule(grid, 7, 8, getBit(bits, 8));

  for (let i = 9; i < 15; i++) {
    setFunctionModule(grid, 14 - i, 8, getBit(bits, i));
  }

  for (let i = 0; i < 8; i++) {
    setFunctionModule(grid, grid.size - 1 - i, 8, getBit(bits, i));
  }

  for (let i = 8; i < 15; i++) {
    setFunctionModule(grid, 8, grid.size - 15 + i, getBit(bits, i));
  }

  setFunctionModule(grid, 8, grid.size - 8, true);
};

const drawVersionBits = (grid: QrGrid): void => {
  if (grid.version < 7) {
    return;
  }

  let rem = grid.version;

  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }

  const bits = (grid.version << 12) | rem;

  for (let i = 0; i < 18; i++) {
    const color = getBit(bits, i);
    const a = grid.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    setFunctionModule(grid, a, b, color);
    setFunctionModule(grid, b, a, color);
  }
};

const drawFunctionPatterns = (grid: QrGrid): void => {
  drawTimingPatterns(grid);
  drawFinderPatterns(grid);
  drawAlignmentPatterns(grid);
  drawFormatBits(grid, 0);
  drawVersionBits(grid);
};

export const initializeFunctionModules = (
  version: number,
  errorCorrection: QrErrorCorrection = "M",
): QrGrid => {
  const grid = createGrid(version, errorCorrection);
  drawFunctionPatterns(grid);

  return grid;
};

const drawCodewordModule = (
  grid: QrGrid,
  data: ReadonlyArray<number>,
  x: number,
  y: number,
  bitIndex: number,
): number => {
  const index = y * grid.size + x;

  if (grid.isFunction[index] === true || bitIndex >= data.length * 8) {
    return bitIndex;
  }

  grid.modules[index] = getBit(data[bitIndex >>> 3] ?? 0, 7 - (bitIndex & 7));

  return bitIndex + 1;
};

const drawCodewords = (grid: QrGrid, data: ReadonlyArray<number>): void => {
  let bitIndex = 0;

  for (let right = grid.size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }

    for (let vert = 0; vert < grid.size; vert++) {
      const upward = ((right + 1) & 2) === 0;

      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = upward ? grid.size - 1 - vert : vert;
        bitIndex = drawCodewordModule(grid, data, x, y, bitIndex);
      }
    }
  }
};

const maskFns: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x, _y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

const applyMask = (grid: QrGrid, mask: number): void => {
  const maskFn = maskFns[mask];

  if (maskFn === undefined) {
    return;
  }

  for (let y = 0; y < grid.size; y++) {
    for (let x = 0; x < grid.size; x++) {
      const index = y * grid.size + x;

      if (grid.isFunction[index] !== true && maskFn(x, y)) {
        grid.modules[index] = !(grid.modules[index] ?? false);
      }
    }
  }
};

const finderPenaltyAddHistory = (
  currentRunLength: number,
  runHistory: Array<number>,
  size: number,
): void => {
  const length = (runHistory[0] ?? 0) === 0 ? currentRunLength + size : currentRunLength;
  runHistory.pop();
  runHistory.unshift(length);
};

const hasFinderPatternCore = (runHistory: ReadonlyArray<number>, n: number): boolean =>
  n > 0 &&
  runHistory[2] === n &&
  runHistory[3] === n * 3 &&
  runHistory[4] === n &&
  runHistory[5] === n;

const hasFinderPatternFirst = (runHistory: ReadonlyArray<number>, n: number): boolean =>
  (runHistory[0] ?? 0) >= n * 4 && (runHistory[6] ?? 0) >= n;

const hasFinderPatternSecond = (runHistory: ReadonlyArray<number>, n: number): boolean =>
  (runHistory[6] ?? 0) >= n * 4 && (runHistory[0] ?? 0) >= n;

const finderPenaltyCountPatterns = (runHistory: ReadonlyArray<number>): number => {
  const n = runHistory[1] ?? 0;

  if (!hasFinderPatternCore(runHistory, n)) {
    return 0;
  }

  const first = hasFinderPatternFirst(runHistory, n) ? 1 : 0;
  const second = hasFinderPatternSecond(runHistory, n) ? 1 : 0;

  return first + second;
};

const finderPenaltyTerminateAndCount = (
  currentRunColor: boolean,
  currentRunLength: number,
  runHistory: Array<number>,
  size: number,
): number => {
  let length = currentRunLength;

  if (currentRunColor) {
    finderPenaltyAddHistory(length, runHistory, size);
    length = 0;
  }

  length += size;
  finderPenaltyAddHistory(length, runHistory, size);

  return finderPenaltyCountPatterns(runHistory);
};

const linePenalty = (cellAt: (index: number) => boolean, size: number): number => {
  let result = 0;
  let runColor = false;
  let runLength = 0;
  const runHistory = [0, 0, 0, 0, 0, 0, 0];

  for (let index = 0; index < size; index++) {
    const color = cellAt(index);

    if (color === runColor) {
      runLength++;

      if (runLength === 5) {
        result += PENALTY_N1;
      } else if (runLength > 5) {
        result += 1;
      }
    } else {
      finderPenaltyAddHistory(runLength, runHistory, size);

      if (!runColor) {
        result += finderPenaltyCountPatterns(runHistory) * PENALTY_N3;
      }

      runColor = color;
      runLength = 1;
    }
  }

  return (
    result + finderPenaltyTerminateAndCount(runColor, runLength, runHistory, size) * PENALTY_N3
  );
};

const blockPenalty = (grid: QrGrid): number => {
  let result = 0;

  for (let y = 0; y < grid.size - 1; y++) {
    for (let x = 0; x < grid.size - 1; x++) {
      const color = getModuleBounded(grid, x, y);

      if (
        color === getModuleBounded(grid, x + 1, y) &&
        color === getModuleBounded(grid, x, y + 1) &&
        color === getModuleBounded(grid, x + 1, y + 1)
      ) {
        result += PENALTY_N2;
      }
    }
  }

  return result;
};

const balancePenalty = (grid: QrGrid): number => {
  let dark = 0;

  for (const module of grid.modules) {
    if (module) {
      dark++;
    }
  }

  const total = grid.size * grid.size;
  const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;

  return k * PENALTY_N4;
};

const getPenaltyScore = (grid: QrGrid): number => {
  let result = 0;

  for (let y = 0; y < grid.size; y++) {
    result += linePenalty((x) => getModuleBounded(grid, x, y), grid.size);
  }

  for (let x = 0; x < grid.size; x++) {
    result += linePenalty((y) => getModuleBounded(grid, x, y), grid.size);
  }

  return result + blockPenalty(grid) + balancePenalty(grid);
};

const chooseMask = (grid: QrGrid): number => {
  let minPenalty = 1_000_000_000;
  let chosen = 0;

  for (let mask = 0; mask < 8; mask++) {
    applyMask(grid, mask);
    drawFormatBits(grid, mask);
    const penalty = getPenaltyScore(grid);

    if (penalty < minPenalty) {
      chosen = mask;
      minPenalty = penalty;
    }

    applyMask(grid, mask);
  }

  return chosen;
};

const packBits = (bits: ReadonlyArray<number>): Array<number> => {
  const codewords = Array.from({ length: Math.ceil(bits.length / 8) }, () => 0);

  for (let index = 0; index < bits.length; index++) {
    const byteIndex = index >>> 3;
    const bit = bits[index] ?? 0;
    codewords[byteIndex] = (codewords[byteIndex] ?? 0) | (bit << (7 - (index & 7)));
  }

  return codewords;
};

const buildDataCodewords = (
  segments: ReadonlyArray<QrSegment>,
  version: number,
  ecl: QrErrorCorrection,
): Array<number> => {
  const bb: Array<number> = [];

  for (const seg of segments) {
    appendBits(seg.mode.modeBits, 4, bb);
    appendBits(seg.numChars, seg.mode.numCharCountBits(version), bb);

    for (const bit of seg.bitData) {
      bb.push(bit);
    }
  }

  const capacityBits = getNumDataCodewords(version, ecl) * 8;
  appendBits(0, Math.min(4, capacityBits - bb.length), bb);
  appendBits(0, (8 - (bb.length % 8)) % 8, bb);

  let padByte = 0xec;

  while (bb.length < capacityBits) {
    appendBits(padByte, 8, bb);
    padByte ^= 0xec ^ 0x11;
  }

  return packBits(bb);
};

const buildMatrix = (
  version: number,
  ecl: QrErrorCorrection,
  dataCodewords: ReadonlyArray<number>,
  mask: number,
): QrMatrix => {
  const grid = createGrid(version, ecl);
  drawFunctionPatterns(grid);
  const allCodewords = addEccAndInterleave(dataCodewords, version, ecl);
  drawCodewords(grid, allCodewords);

  const finalMask = mask === -1 ? chooseMask(grid) : mask;
  applyMask(grid, finalMask);
  drawFormatBits(grid, finalMask);

  return QrMatrix({
    version,
    size: grid.size,
    errorCorrection: ecl,
    mask: finalMask,
    modules: grid.modules.slice(),
  });
};

export interface QrEncodeOptions {
  readonly errorCorrection?: QrErrorCorrection;
  readonly minVersion?: number;
  readonly maxVersion?: number;
  readonly mask?: number;
  readonly boostEcc?: boolean;
}

interface ResolvedQrOptions {
  readonly errorCorrection: QrErrorCorrection;
  readonly minVersion: number;
  readonly maxVersion: number;
  readonly mask: number;
  readonly boostEcc: boolean;
}

interface FittingVersion {
  readonly version: number;
  readonly usedBits: number;
}

const resolveOptionsResult = (
  options: QrEncodeOptions,
): Result.Result<ResolvedQrOptions, QrCapacityError> => {
  const errorCorrection = options.errorCorrection ?? "M";
  const minVersion = options.minVersion ?? MIN_VERSION;
  const maxVersion = options.maxVersion ?? MAX_VERSION;
  const mask = options.mask ?? -1;
  const boostEcc = options.boostEcc ?? true;

  if (
    !Number.isInteger(minVersion) ||
    !Number.isInteger(maxVersion) ||
    minVersion < MIN_VERSION ||
    maxVersion > MAX_VERSION ||
    minVersion > maxVersion
  ) {
    return Result.fail(QrCapacityError.make({ reason: "Invalid QR version range" }));
  }

  if (!Number.isInteger(mask) || mask < -1 || mask > 7) {
    return Result.fail(QrCapacityError.make({ reason: "Invalid QR mask" }));
  }

  return Result.succeed({ errorCorrection, minVersion, maxVersion, mask, boostEcc });
};

const findFittingVersion = (
  segments: ReadonlyArray<QrSegment>,
  ecl: QrErrorCorrection,
  minVersion: number,
  maxVersion: number,
): Option.Option<FittingVersion> => {
  for (let version = minVersion; version <= maxVersion; version++) {
    const capacityBits = getNumDataCodewords(version, ecl) * 8;
    const usedBits = getTotalBits(segments, version);

    if (usedBits >= 0 && usedBits <= capacityBits) {
      return Option.some({ version, usedBits });
    }
  }

  return Option.none();
};

const boostErrorCorrection = (
  initial: QrErrorCorrection,
  version: number,
  usedBits: number,
  boostEcc: boolean,
): QrErrorCorrection => {
  if (!boostEcc) {
    return initial;
  }

  let result = initial;

  for (const candidate of BOOST_LEVELS) {
    if (usedBits <= getNumDataCodewords(version, candidate) * 8) {
      result = candidate;
    }
  }

  return result;
};

export const encodeSegmentsResult = (
  segments: ReadonlyArray<QrSegment>,
  options: QrEncodeOptions = {},
): Result.Result<QrMatrix, QrCapacityError> => {
  const resolved = resolveOptionsResult(options);

  if (Result.isFailure(resolved)) {
    return Result.fail(resolved.failure);
  }

  const resolvedOptions = resolved.success;

  if (Arr.some(segments, (segment) => !segment.valid)) {
    return Result.fail(QrCapacityError.make({ reason: "Segment contains invalid data" }));
  }

  const fitting = findFittingVersion(
    segments,
    resolvedOptions.errorCorrection,
    resolvedOptions.minVersion,
    resolvedOptions.maxVersion,
  );

  if (Option.isNone(fitting)) {
    return Result.fail(
      QrCapacityError.make({
        reason: "Data too long for requested QR version range",
      }),
    );
  }

  const { version, usedBits } = fitting.value;

  const ecl = boostErrorCorrection(
    resolvedOptions.errorCorrection,
    version,
    usedBits,
    resolvedOptions.boostEcc,
  );

  const dataCodewords = buildDataCodewords(segments, version, ecl);

  return Result.succeed(buildMatrix(version, ecl, dataCodewords, resolvedOptions.mask));
};

export const encodeSegments = (
  segments: ReadonlyArray<QrSegment>,
  options: QrEncodeOptions = {},
): Effect.Effect<QrMatrix, QrCapacityError> =>
  Effect.fromResult(encodeSegmentsResult(segments, options));

export const encodeTextResult = (
  text: string,
  options: QrEncodeOptions = {},
): Result.Result<QrMatrix, QrCapacityError> =>
  encodeSegmentsResult(QrSegment.fromText(text), options);

export const encodeText = (
  text: string,
  options: QrEncodeOptions = {},
): Effect.Effect<QrMatrix, QrCapacityError> => encodeSegments(QrSegment.fromText(text), options);

export const encodeBinaryResult = (
  bytes: Uint8Array,
  options: QrEncodeOptions = {},
): Result.Result<QrMatrix, QrCapacityError> =>
  encodeSegmentsResult([QrSegment.bytes(bytes)], options);

export const encodeBinary = (
  bytes: Uint8Array,
  options: QrEncodeOptions = {},
): Effect.Effect<QrMatrix, QrCapacityError> => encodeSegments([QrSegment.bytes(bytes)], options);
