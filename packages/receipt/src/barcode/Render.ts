import * as Array from "effect/Array";
import { getModule, type BitRun, type QrMatrix } from "./Model.ts";

export interface QrRenderOptions {
  readonly moduleSize?: number;
  readonly quietZone?: number;
}

export interface BitRunRenderOptions {
  readonly moduleWidth?: number;
  readonly height?: number;
  readonly quietZone?: number;
}

export interface HalfBlockOptions {
  readonly quietZone?: number;
  readonly invert?: boolean;
}

export interface SvgPathResult {
  readonly path: string;
  readonly width: number;
  readonly height: number;
}

export interface RasterBitmap {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

interface Run {
  readonly start: number;
  readonly end: number;
}

const resolvePositiveInt = (fallback: number, value?: number): number => {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  const floored = Math.floor(value);

  return floored >= 1 ? floored : fallback;
};

const resolveNonNegativeInt = (fallback: number, value?: number): number => {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  const floored = Math.floor(value);

  return floored >= 0 ? floored : fallback;
};

const formatNumber = (value: number): string => `${Math.round(value * 100) / 100}`;

const rectCommand = (x: number, y: number, width: number, height: number): string =>
  `M ${formatNumber(x)} ${formatNumber(y)} h ${formatNumber(width)} v ${formatNumber(height)} h -${formatNumber(width)} z`;

const collectMatrixRuns = (matrix: QrMatrix, y: number): ReadonlyArray<Run> => {
  const runs: Array<Run> = [];
  let x = 0;

  while (x < matrix.size) {
    if (!getModule(matrix, x, y)) {
      x += 1;
      continue;
    }

    let end = x + 1;

    while (end < matrix.size && getModule(matrix, end, y)) {
      end += 1;
    }

    runs.push({ start: x, end });
    x = end;
  }

  return runs;
};

const collectBitRuns = (bits: string): ReadonlyArray<Run> => {
  const runs: Array<Run> = [];
  let index = 0;

  while (index < bits.length) {
    if (bits[index] !== "1") {
      index += 1;
      continue;
    }

    let end = index + 1;

    while (end < bits.length && bits[end] === "1") {
      end += 1;
    }

    runs.push({ start: index, end });
    index = end;
  }

  return runs;
};

export const qrMatrixToSvgPath = (matrix: QrMatrix, options?: QrRenderOptions): SvgPathResult => {
  const moduleSize = resolvePositiveInt(4, options?.moduleSize);
  const quietZone = resolveNonNegativeInt(4, options?.quietZone);
  const totalModules = matrix.size + quietZone * 2;
  const width = totalModules * moduleSize;
  const commands: Array<string> = [];

  for (let y = 0; y < matrix.size; y += 1) {
    const runs = collectMatrixRuns(matrix, y);

    for (const run of runs) {
      commands.push(
        rectCommand(
          (run.start + quietZone) * moduleSize,
          (y + quietZone) * moduleSize,
          (run.end - run.start) * moduleSize,
          moduleSize,
        ),
      );
    }
  }

  return { path: Array.join(commands, " "), width, height: width };
};

export const bitRunToSvgPath = (bitRun: BitRun, options?: BitRunRenderOptions): SvgPathResult => {
  const moduleWidth = resolvePositiveInt(2, options?.moduleWidth);
  const height = resolvePositiveInt(60, options?.height);
  const quietZone = resolveNonNegativeInt(10, options?.quietZone);
  const width = (bitRun.bits.length + quietZone * 2) * moduleWidth;

  const commands = Array.map(collectBitRuns(bitRun.bits), (run) =>
    rectCommand(
      (run.start + quietZone) * moduleWidth,
      0,
      (run.end - run.start) * moduleWidth,
      height,
    ),
  );

  return { path: Array.join(commands, " "), width, height };
};

const halfBlockGlyph = (top: boolean, bottom: boolean): string => {
  if (top && bottom) {
    return "█";
  }

  if (top) {
    return "▀";
  }

  if (bottom) {
    return "▄";
  }

  return " ";
};

const isDarkModule = (
  matrix: QrMatrix,
  x: number,
  y: number,
  quietZone: number,
  invert: boolean,
): boolean => {
  const innerX = x - quietZone;
  const innerY = y - quietZone;
  const inBounds = innerX >= 0 && innerY >= 0 && innerX < matrix.size && innerY < matrix.size;
  const dark = inBounds && getModule(matrix, innerX, innerY);

  return invert ? !dark : dark;
};

export const qrMatrixToHalfBlocks = (
  matrix: QrMatrix,
  options?: HalfBlockOptions,
): ReadonlyArray<string> => {
  const quietZone = resolveNonNegativeInt(4, options?.quietZone);
  const invert = options?.invert ?? false;
  const totalWidth = matrix.size + quietZone * 2;
  const totalRows = matrix.size + quietZone * 2;
  const lines: Array<string> = [];

  for (let y = 0; y < totalRows; y += 2) {
    const glyphs: Array<string> = [];

    for (let x = 0; x < totalWidth; x += 1) {
      const top = isDarkModule(matrix, x, y, quietZone, invert);
      const bottom = y + 1 < totalRows ? isDarkModule(matrix, x, y + 1, quietZone, invert) : invert;

      glyphs.push(halfBlockGlyph(top, bottom));
    }

    lines.push(Array.join(glyphs, ""));
  }

  return lines;
};

const setRasterPixel = (data: Uint8Array, widthBytes: number, x: number, y: number): void => {
  const byteIndex = y * widthBytes + Math.floor(x / 8);
  const bit = 7 - (x % 8);
  const current = data[byteIndex] ?? 0;

  data[byteIndex] = current | (1 << bit);
};

export const qrMatrixToRaster = (matrix: QrMatrix, options?: QrRenderOptions): RasterBitmap => {
  const moduleSize = resolvePositiveInt(4, options?.moduleSize);
  const quietZone = resolveNonNegativeInt(4, options?.quietZone);
  const width = (matrix.size + quietZone * 2) * moduleSize;
  const height = width;
  const widthBytes = Math.ceil(width / 8);
  const data = new Uint8Array(widthBytes * height);

  for (let y = 0; y < matrix.size; y += 1) {
    for (let x = 0; x < matrix.size; x += 1) {
      if (!getModule(matrix, x, y)) {
        continue;
      }

      const baseX = (x + quietZone) * moduleSize;
      const baseY = (y + quietZone) * moduleSize;

      for (let dy = 0; dy < moduleSize; dy += 1) {
        for (let dx = 0; dx < moduleSize; dx += 1) {
          setRasterPixel(data, widthBytes, baseX + dx, baseY + dy);
        }
      }
    }
  }

  return { width, height, data };
};

export const bitRunToRaster = (bitRun: BitRun, options?: BitRunRenderOptions): RasterBitmap => {
  const moduleWidth = resolvePositiveInt(2, options?.moduleWidth);
  const height = resolvePositiveInt(60, options?.height);
  const quietZone = resolveNonNegativeInt(10, options?.quietZone);
  const width = (bitRun.bits.length + quietZone * 2) * moduleWidth;
  const widthBytes = Math.ceil(width / 8);
  const data = new Uint8Array(widthBytes * height);
  const runs = collectBitRuns(bitRun.bits);

  for (const run of runs) {
    const startX = (run.start + quietZone) * moduleWidth;
    const endX = (run.end + quietZone) * moduleWidth;

    for (let y = 0; y < height; y += 1) {
      for (let x = startX; x < endX; x += 1) {
        setRasterPixel(data, widthBytes, x, y);
      }
    }
  }

  return { width, height, data };
};
