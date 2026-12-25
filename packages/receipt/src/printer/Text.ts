import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import * as Qr from "../barcode/Qr.ts";
import * as Render from "../barcode/Render.ts";
import type { Alignment, ColumnSpec, Doc, QrCodeOptions } from "./Doc.ts";

export interface TextOptions {
  readonly width?: number;
  readonly qrMode?: "placeholder" | "unicode";
}

export type PreviewOptions = TextOptions;

const defaultWidth = 42;

interface ResolvedColumn {
  readonly lines: ReadonlyArray<string>;
  readonly align: Alignment;
  readonly width: number;
}

const resolveWidth = (width?: number): number => {
  if (width === undefined || !Number.isFinite(width)) {
    return defaultWidth;
  }

  const floored = Math.floor(width);

  return floored >= 1 ? floored : defaultWidth;
};

const safeCount = (value: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }

  const floored = Math.floor(value);

  return floored >= 0 ? floored : 0;
};

const blankLines = (count: number): ReadonlyArray<string> => {
  const limit = safeCount(count);
  const output: Array<string> = [];

  for (let index = 0; index < limit; index += 1) {
    output.push("");
  }

  return output;
};

const chunks = (value: string, width: number): ReadonlyArray<string> => {
  const output: Array<string> = [];
  let remaining = value;

  while (remaining.length > width) {
    output.push(Str.slice(remaining, 0, width));
    remaining = Str.slice(remaining, width);
  }

  if (remaining.length > 0) {
    output.push(remaining);
  }

  return output;
};

const wrapParagraph = (line: string, width: number): ReadonlyArray<string> => {
  if (line.length <= width) {
    return [line];
  }

  if (Str.trim(line).length === 0) {
    return chunks(line, width);
  }

  const output: Array<string> = [];
  let remaining = line;

  while (remaining.length > width) {
    const windowText = Str.slice(remaining, 0, width + 1);
    const breakIndex = Option.getOrElse(Str.lastIndexOf(windowText, " "), () => -1);
    const head = breakIndex > 0 ? Str.trimEnd(Str.slice(remaining, 0, breakIndex)) : "";

    if (head.length > 0) {
      output.push(head);
      remaining = Str.trimStart(Str.slice(remaining, breakIndex + 1));

      if (remaining.length === 0) {
        return output;
      }
    } else {
      output.push(Str.slice(remaining, 0, width));
      remaining = Str.slice(remaining, width);
    }
  }

  if (remaining.length > 0) {
    output.push(remaining);
  }

  return output;
};

const wrapText = (value: string, width: number): ReadonlyArray<string> => {
  if (value.length === 0) {
    return [""];
  }

  return Array.flatMap(Str.split(value, /\r\n|\r|\n/u), (line) => wrapParagraph(line, width));
};

const padCell = (line: string, width: number, alignment: Alignment): string => {
  const clipped = Str.slice(line, 0, width);
  const padding = Math.max(0, width - clipped.length);

  if (alignment === "right") {
    return `${Str.repeat(" ", padding)}${clipped}`;
  }

  if (alignment === "center") {
    const left = Math.floor(padding / 2);

    return `${Str.repeat(" ", left)}${clipped}${Str.repeat(" ", padding - left)}`;
  }

  return `${clipped}${Str.repeat(" ", padding)}`;
};

const alignLines = (
  lines: ReadonlyArray<string>,
  alignment: Alignment,
  width: number,
): ReadonlyArray<string> =>
  Array.map(lines, (line) => {
    const clipped = Str.slice(line, 0, width);
    const padding = Math.max(0, width - clipped.length);

    if (alignment === "right") {
      return `${Str.repeat(" ", padding)}${clipped}`;
    }

    if (alignment === "center") {
      return `${Str.repeat(" ", Math.floor(padding / 2))}${clipped}`;
    }

    return clipped;
  });

const explicitRequest = (width?: number): number => {
  if (width === undefined || !Number.isFinite(width)) {
    return 0;
  }

  return Math.max(0, Math.floor(width) - 1);
};

const distributeAutoWidths = (
  columns: ReadonlyArray<ColumnSpec>,
  widths: ReadonlyArray<number>,
  remaining: number,
  autoCount: number,
): ReadonlyArray<number> => {
  if (autoCount === 0) {
    return widths;
  }

  const share = Math.floor(remaining / autoCount);
  let bonus = remaining % autoCount;
  const next = Array.map(widths, (cellWidth) => cellWidth);

  for (let index = 0; index < columns.length; index += 1) {
    if (columns[index]?.width === undefined) {
      next[index] = (next[index] ?? 1) + share + (bonus > 0 ? 1 : 0);

      if (bonus > 0) {
        bonus -= 1;
      }
    }
  }

  return next;
};

const distributeExplicitWidths = (
  requests: ReadonlyArray<number>,
  widths: ReadonlyArray<number>,
  remaining: number,
  explicitTotal: number,
): ReadonlyArray<number> => {
  const next = Array.map(widths, (cellWidth, index) => {
    const request = requests[index] ?? 0;

    return cellWidth + (request > 0 ? Math.floor((request * remaining) / explicitTotal) : 0);
  });

  let leftover =
    remaining - Array.reduce(next, 0, (sum, cellWidth) => sum + Math.max(0, cellWidth - 1));

  let cursor = 0;

  while (leftover > 0 && cursor < next.length) {
    if ((requests[cursor] ?? 0) > 0) {
      next[cursor] = (next[cursor] ?? 1) + 1;
      leftover -= 1;
    }

    cursor += 1;
  }

  return next;
};

const allocateWidths = (
  columns: ReadonlyArray<ColumnSpec>,
  width: number,
): ReadonlyArray<number> => {
  const requests: Array<number> = [];
  const widths: Array<number> = [];
  let explicitTotal = 0;
  let autoCount = 0;

  for (const column of columns) {
    const request = column.width === undefined ? 0 : explicitRequest(column.width);

    if (column.width === undefined) {
      autoCount += 1;
    }

    explicitTotal += request;
    requests.push(request);
    widths.push(1);
  }

  const remaining = width - columns.length;

  if (explicitTotal <= remaining) {
    const withExplicit = Array.map(
      widths,
      (cellWidth, index) => cellWidth + (requests[index] ?? 0),
    );

    return distributeAutoWidths(columns, withExplicit, remaining - explicitTotal, autoCount);
  }

  return distributeExplicitWidths(requests, widths, remaining, explicitTotal);
};

const layoutColumns = (
  columns: ReadonlyArray<ColumnSpec>,
  width: number,
): ReadonlyArray<string> => {
  if (columns.length === 0) {
    return [];
  }

  if (columns.length > width) {
    return Array.flatMap(columns, (column) =>
      alignLines(wrapText(column.text, width), column.align ?? "left", width),
    );
  }

  const widths = allocateWidths(columns, width);

  const cells: ReadonlyArray<ResolvedColumn> = Array.map(columns, (column, index) => {
    const cellWidth = widths[index] ?? 1;

    return {
      lines: wrapText(column.text, cellWidth),
      align: column.align ?? "left",
      width: cellWidth,
    };
  });

  const rowCount = Array.reduce(cells, 0, (max, cell) => Math.max(max, cell.lines.length));
  const rows: Array<string> = [];

  for (let row = 0; row < rowCount; row += 1) {
    const parts = Array.map(cells, (cell) =>
      padCell(cell.lines[row] ?? "", cell.width, cell.align),
    );

    rows.push(Str.trimEnd(Array.join(parts, "")));
  }

  return rows;
};

const ruleLine = (char: string, width: number): string => {
  const sanitized = Str.replace(char, /[\r\n]+/gu, " ");
  const glyph = sanitized.length === 0 ? "-" : sanitized;
  const repeated = Str.repeat(glyph, Math.ceil(width / glyph.length));

  return Str.slice(repeated, 0, width);
};

interface LayoutContext {
  readonly width: number;
  readonly qrMode: "placeholder" | "unicode";
}

const qrPlaceholder = (data: string, width: number): ReadonlyArray<string> =>
  wrapText(`[QR Code] ${data}`, width);

const renderQrUnicode = (
  data: string,
  options: QrCodeOptions,
  context: LayoutContext,
): ReadonlyArray<string> => {
  const qrOptions =
    options.errorCorrection === undefined
      ? undefined
      : { errorCorrection: options.errorCorrection };

  const encoded = Qr.encodeTextResult(data, qrOptions);

  if (Result.isFailure(encoded)) {
    return qrPlaceholder(data, context.width);
  }

  const lines = Render.qrMatrixToHalfBlocks(encoded.success);
  const widest = Array.reduce(lines, 0, (max, line) => Math.max(max, line.length));

  if (widest > context.width) {
    return qrPlaceholder(data, context.width);
  }

  return lines;
};

const layoutDoc = (document: Doc, context: LayoutContext): ReadonlyArray<string> =>
  Match.value(document).pipe(
    Match.tag("Empty", () => []),
    Match.tag("Text", (node) => wrapText(node.value, context.width)),
    Match.tag("Line", (node) => wrapText(node.value, context.width)),
    Match.tag("Columns", (node) => layoutColumns(node.columns, context.width)),
    Match.tag("Rule", (node) => [ruleLine(node.char, context.width)]),
    Match.tag("Feed", (node) => blankLines(node.lines)),
    Match.tag("Align", (node) =>
      alignLines(layoutDoc(node.doc, context), node.align, context.width),
    ),
    Match.tag("Style", (node) => layoutDoc(node.doc, context)),
    Match.tag("Concat", (node) => Array.flatMap(node.docs, (child) => layoutDoc(child, context))),
    Match.tag("Barcode", (node) =>
      wrapText(`[Barcode ${node.options.symbology}] ${node.data}`, context.width),
    ),
    Match.tag("QrCode", (node) =>
      context.qrMode === "unicode"
        ? renderQrUnicode(node.data, node.options, context)
        : qrPlaceholder(node.data, context.width),
    ),
    Match.tag("RasterImage", (node) =>
      wrapText(`[Image ${node.image.width}x${node.image.height}]`, context.width),
    ),
    Match.tag("Cut", (node) => wrapText(`[Cut: ${node.mode}]`, context.width)),
    Match.tag("CashDrawerPulse", (node) =>
      wrapText(`[Cash drawer pulse: pin ${node.pin}]`, context.width),
    ),
    Match.tag("Beep", (node) => wrapText(`[Beep x${safeCount(node.count)}]`, context.width)),
    Match.exhaustive,
  );

export const renderLines = (document: Doc, options?: TextOptions): ReadonlyArray<string> => {
  const width = resolveWidth(options?.width);
  const qrMode = options?.qrMode === "unicode" ? "unicode" : "placeholder";

  return layoutDoc(document, { width, qrMode });
};

export const render = (document: Doc, options?: TextOptions): string =>
  Array.join(renderLines(document, options), "\n");
