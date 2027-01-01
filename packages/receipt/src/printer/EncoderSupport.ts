import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as EResult from "effect/Result";
import * as Str from "effect/String";
import * as CheckDigit from "../barcode/CheckDigit.ts";
import * as Code39 from "../barcode/Code39.ts";
import * as Code128 from "../barcode/Code128.ts";
import * as Ean8 from "../barcode/Ean8.ts";
import * as Ean13 from "../barcode/Ean13.ts";
import type { BarcodeError } from "../barcode/Error.ts";
import * as Itf14 from "../barcode/Itf14.ts";
import type { BitRun } from "../barcode/Model.ts";
import * as Qr from "../barcode/Qr.ts";
import * as Render from "../barcode/Render.ts";
import * as UpcA from "../barcode/UpcA.ts";
import type * as Doc from "./Doc.ts";
import { PrinterEncodeError } from "./Error.ts";
import * as Profile from "./Profile.ts";

export type ProtocolName = "escpos" | "starprnt";

export type Codepage = "cp437" | "cp858" | "utf8";

export interface EncodeOptions {
  readonly width?: number;
  readonly codepage?: Codepage;
  readonly profile?: Profile.ProfileName | Profile.Profile;
}

export interface EncodeFailure {
  readonly ok: false;
  readonly error: PrinterEncodeError;
}

export interface EncodeSuccess<A> {
  readonly ok: true;
  readonly value: A;
}

export type Result<A> = EncodeFailure | EncodeSuccess<A>;

export const fail = <A>(protocol: ProtocolName, reason: string): Result<A> => ({
  ok: false,
  error: PrinterEncodeError.make({ protocol, reason }),
});

export const ok = <A>(value: A): Result<A> => ({ ok: true, value });

const done: Result<null> = ok(null);

export const resolveEncoderProfile = (
  protocol: ProtocolName,
  profile?: Profile.ProfileName | Profile.Profile,
): Result<Option.Option<Profile.Profile>> => {
  if (profile === undefined) {
    return ok(Option.none());
  }

  const resolved = Profile.resolveProfile(profile);

  if (Option.isNone(resolved)) {
    const label = Predicate.isString(profile) ? profile : profile.name;

    return fail(protocol, `Unknown printer profile "${label}"`);
  }

  return ok(resolved);
};

const CP437High =
  "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5" +
  "\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192" +
  "\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb" +
  "\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510" +
  "\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567" +
  "\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580" +
  "\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229" +
  "\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0";

const CP858High =
  "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5" +
  "\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00f8\u00a3\u00d8\u00d7\u0192" +
  "\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u00ae\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb" +
  "\u2591\u2592\u2593\u2502\u2524\u00c1\u00c2\u00c0\u00a9\u2563\u2551\u2557\u255d\u00a2\u00a5\u2510" +
  "\u2514\u2534\u252c\u251c\u2500\u253c\u00e3\u00c3\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u00a4" +
  "\u00f0\u00d0\u00ca\u00cb\u00c8\u20ac\u00cd\u00ce\u00cf\u2518\u250c\u2588\u2584\u00a6\u00cc\u2580" +
  "\u00d3\u00df\u00d4\u00d2\u00f5\u00d5\u00b5\u00fe\u00de\u00da\u00db\u00d9\u00fd\u00dd\u00af\u00b4" +
  "\u00ad\u00b1\u2017\u00be\u00b6\u00a7\u00f7\u00b8\u00b0\u00a8\u00b7\u00b9\u00b3\u00b2\u25a0\u00a0";

const codePoint = (value: string): number => Option.getOrElse(Str.codePointAt(value, 0), () => 0);

export const encodeUtf8 = (value: string): Array<number> => {
  const bytes: Array<number> = [];

  for (const char of value) {
    const code = codePoint(char);

    if (code <= 0x7f) {
      bytes.push(code);
      continue;
    }

    if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      continue;
    }

    if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
      continue;
    }

    bytes.push(
      0xf0 | (code >> 18),
      0x80 | ((code >> 12) & 0x3f),
      0x80 | ((code >> 6) & 0x3f),
      0x80 | (code & 0x3f),
    );
  }

  return bytes;
};

export const asciiBytes = (value: string): Array<number> => {
  const bytes: Array<number> = [];

  for (const char of value) {
    bytes.push(codePoint(char));
  }

  return bytes;
};

const encodeTextBytes = (
  protocol: ProtocolName,
  codepage: Codepage,
  value: string,
): Result<Array<number>> => {
  if (codepage === "utf8") {
    return ok(encodeUtf8(value));
  }

  const high = codepage === "cp858" ? CP858High : CP437High;
  const bytes: Array<number> = [];

  for (const char of value) {
    const code = codePoint(char);

    if (code <= 0x7f) {
      bytes.push(code);
      continue;
    }

    const index = Option.getOrElse(Str.indexOf(high, char), () => -1);

    if (index < 0) {
      return fail(protocol, `Character ${char} is not representable in ${codepage}`);
    }

    bytes.push(0x80 + index);
  }

  return ok(bytes);
};

export interface StyleState {
  readonly bold: boolean;
  readonly underline: boolean;
  readonly invert: boolean;
  readonly width: Doc.TextSize;
  readonly height: Doc.TextSize;
}

export interface QrRequest {
  readonly bytes: ReadonlyArray<number>;
  readonly size: number;
  readonly errorCorrection: "L" | "M" | "Q" | "H";
  readonly model: Doc.QrCodeModel;
}

export interface ValidatedImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: ReadonlyArray<number>;
  readonly rgba: boolean;
  readonly bit: boolean;
}

export interface ProtocolEncoder {
  readonly protocol: ProtocolName;
  readonly defaultWidth: number;
  readonly newline: ReadonlyArray<number>;
  readonly init: ReadonlyArray<number>;
  alignment(align: Doc.Alignment): ReadonlyArray<number>;
  bold(enabled: boolean): ReadonlyArray<number>;
  underline(enabled: boolean): ReadonlyArray<number>;
  invert(enabled: boolean): ReadonlyArray<number>;
  size(width: Doc.TextSize, height: Doc.TextSize): ReadonlyArray<number>;
  codepage(codepage: Codepage): ReadonlyArray<number>;
  barcode(data: string, options: Doc.BarcodeOptions): Result<ReadonlyArray<number>>;
  qrCode(data: string, options: Doc.QrCodeOptions): Result<ReadonlyArray<number>>;
  rasterImage(
    image: Doc.RasterImageData,
    options?: Doc.RasterImageOptions,
  ): Result<ReadonlyArray<number>>;
  cut(mode: Doc.CutMode, feed?: boolean | number): Result<ReadonlyArray<number>>;
  cashDrawerPulse(pin: 0 | 1): ReadonlyArray<number>;
  beep(count: number): Result<ReadonlyArray<number>>;
}

interface WalkerState {
  readonly protocol: ProtocolEncoder;
  readonly width: number;
  readonly codepage: Codepage;
  readonly out: Array<number>;
  align: Doc.Alignment;
  style: StyleState;
  cursor: number;
}

const append = (out: Array<number>, bytes: ReadonlyArray<number>): void => {
  for (const byte of bytes) {
    out.push(byte);
  }
};

const tokenize = (value: string): ReadonlyArray<string> =>
  Option.getOrElse(Str.match(value, /[ \t]+|[^ \t]+/gu), (): ReadonlyArray<string> => []);

const isTextSize = (value: number): value is Doc.TextSize => value === 1 || value === 2;

const resolveWidth = (
  protocol: ProtocolName,
  defaultWidth: number,
  width?: number,
): Result<number> => {
  if (width === undefined) {
    return ok(defaultWidth);
  }

  if (!Number.isInteger(width) || width < 1 || width > 65535) {
    return fail(protocol, "Width must be a positive integer");
  }

  return ok(width);
};

const resolveCodepage = (protocol: ProtocolName, codepage?: Codepage): Result<Codepage> => {
  if (codepage === undefined) {
    return ok("cp437");
  }

  switch (codepage) {
    case "cp437":
    case "cp858":
    case "utf8":
      return ok(codepage);
    default:
      return fail(protocol, "Unsupported codepage");
  }
};

const resolveAlignment = (protocol: ProtocolName, align: Doc.Alignment): Result<Doc.Alignment> => {
  switch (align) {
    case "left":
    case "center":
    case "right":
      return ok(align);
    default:
      return fail(protocol, "Unsupported alignment");
  }
};

const resolveCutMode = (protocol: ProtocolName, mode: Doc.CutMode): Result<Doc.CutMode> => {
  switch (mode) {
    case "full":
    case "partial":
      return ok(mode);
    default:
      return fail(protocol, "Unsupported cut mode");
  }
};

const resolveStyle = (
  protocol: ProtocolName,
  current: StyleState,
  incoming: Doc.TextStyle,
): Result<StyleState> => {
  let width = current.width;
  let height = current.height;

  if (incoming.width !== undefined) {
    if (!isTextSize(incoming.width)) {
      return fail(protocol, "Text width must be 1 or 2");
    }

    width = incoming.width;
  }

  if (incoming.height !== undefined) {
    if (!isTextSize(incoming.height)) {
      return fail(protocol, "Text height must be 1 or 2");
    }

    height = incoming.height;
  }

  return ok({
    bold: incoming.bold ?? current.bold,
    underline: incoming.underline ?? current.underline,
    invert: incoming.invert ?? current.invert,
    width,
    height,
  });
};

const styleTransition = (
  protocol: ProtocolEncoder,
  from: StyleState,
  to: StyleState,
): Array<number> => {
  const bytes: Array<number> = [];

  if (from.bold !== to.bold) {
    append(bytes, protocol.bold(to.bold));
  }

  if (from.underline !== to.underline) {
    append(bytes, protocol.underline(to.underline));
  }

  if (from.invert !== to.invert) {
    append(bytes, protocol.invert(to.invert));
  }

  if (from.width !== to.width || from.height !== to.height) {
    append(bytes, protocol.size(to.width, to.height));
  }

  return bytes;
};

const writeNewline = (state: WalkerState): void => {
  append(state.out, state.protocol.newline);
  state.cursor = 0;
};

const emitText = (state: WalkerState, value: string): Result<null> => {
  if (value.length === 0) {
    return done;
  }

  const encoded = encodeTextBytes(state.protocol.protocol, state.codepage, value);

  if (!encoded.ok) {
    return encoded;
  }

  append(state.out, encoded.value);

  return done;
};

const emitClipped = (state: WalkerState, value: string): Result<null> => {
  const charWidth = state.style.width;
  const remainingChars = Math.max(0, Math.floor((state.width - state.cursor) / charWidth));

  if (remainingChars === 0) {
    return done;
  }

  const chars = Array.fromIterable(value).slice(0, remainingChars);
  const piece = Array.join(chars, "");
  const emitted = emitText(state, piece);

  if (!emitted.ok) {
    return emitted;
  }

  state.cursor += chars.length * charWidth;

  return done;
};

const writeSegment = (state: WalkerState, segment: string): Result<null> => {
  if (segment.length === 0) {
    return done;
  }

  const tokens = tokenize(segment);
  let pendingSpace = "";

  for (const token of tokens) {
    const charWidth = state.style.width;

    if (/^[ \t]+$/u.test(token)) {
      if (state.cursor === 0) {
        const emitted = emitClipped(state, token);

        if (!emitted.ok) {
          return emitted;
        }
      } else {
        pendingSpace = token;
      }

      continue;
    }

    const tokenChars = Array.fromIterable(token);
    const wordWidth = tokenChars.length * charWidth;

    if (wordWidth <= state.width) {
      const spaceChars = Array.fromIterable(pendingSpace);
      const spaceWidth = spaceChars.length * charWidth;
      pendingSpace = "";

      if (state.cursor + spaceWidth + wordWidth <= state.width) {
        if (spaceChars.length > 0) {
          const emittedSpace = emitText(state, Array.join(spaceChars, ""));

          if (!emittedSpace.ok) {
            return emittedSpace;
          }

          state.cursor += spaceWidth;
        }

        const emittedWord = emitText(state, token);

        if (!emittedWord.ok) {
          return emittedWord;
        }

        state.cursor += wordWidth;
        continue;
      }

      if (state.cursor > 0) {
        writeNewline(state);
      }

      const emittedWord = emitText(state, token);

      if (!emittedWord.ok) {
        return emittedWord;
      }

      state.cursor += wordWidth;
      continue;
    }

    pendingSpace = "";

    if (state.cursor > 0) {
      writeNewline(state);
    }

    const maxChars = Math.max(1, Math.floor(state.width / charWidth));

    for (let offset = 0; offset < tokenChars.length; offset += maxChars) {
      const chunk = tokenChars.slice(offset, offset + maxChars);
      const chunkWidth = chunk.length * charWidth;

      if (state.cursor + chunkWidth > state.width && state.cursor > 0) {
        writeNewline(state);
      }

      const emittedChunk = emitText(state, Array.join(chunk, ""));

      if (!emittedChunk.ok) {
        return emittedChunk;
      }

      state.cursor += chunkWidth;

      if (offset + maxChars < tokenChars.length) {
        writeNewline(state);
      }
    }
  }

  if (pendingSpace.length > 0) {
    return emitClipped(state, pendingSpace);
  }

  return done;
};

const writeText = (state: WalkerState, value: string): Result<null> => {
  const segments = Str.split(value, /\r\n|\r|\n/u);

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] ?? "";
    const emitted = writeSegment(state, segment);

    if (!emitted.ok) {
      return emitted;
    }

    if (index < segments.length - 1) {
      writeNewline(state);
    }
  }

  return done;
};

const writeRule = (state: WalkerState, char: string): Result<null> => {
  const charWidth = state.style.width;
  const charChars = Array.fromIterable(char);

  if (charChars.length === 0) {
    return fail(state.protocol.protocol, "Rule character must not be empty");
  }

  if (state.cursor > 0) {
    writeNewline(state);
  }

  const unitWidth = charChars.length * charWidth;
  const count = Math.floor(state.width / unitWidth);

  if (count < 1) {
    return fail(state.protocol.protocol, "Rule character is wider than the paper width");
  }

  const emitted = emitText(state, Str.repeat(char, count));

  if (!emitted.ok) {
    return emitted;
  }

  state.cursor = count * unitWidth;
  writeNewline(state);

  return done;
};

const writeFeed = (state: WalkerState, lines: number): Result<null> => {
  if (!Number.isInteger(lines) || lines < 0 || lines > 1000) {
    return fail(state.protocol.protocol, "Feed lines must be an integer between 0 and 1000");
  }

  for (let index = 0; index < lines; index += 1) {
    writeNewline(state);
  }

  return done;
};

const wrapColumnText = (value: string, maxChars: number): ReadonlyArray<string> => {
  const result: Array<string> = [];

  for (const explicitLine of Str.split(value, /\r\n|\r|\n/u)) {
    if (explicitLine.length === 0) {
      result.push("");
      continue;
    }

    const tokens = tokenize(explicitLine);
    let current = "";

    for (const token of tokens) {
      const tokenChars = Array.fromIterable(token);

      if (/^[ \t]+$/u.test(token)) {
        const room = maxChars - Array.fromIterable(current).length;

        if (room > 0) {
          current += Array.join(tokenChars.slice(0, room), "");
        }

        continue;
      }

      const currentChars = Array.fromIterable(current);

      if (currentChars.length + tokenChars.length <= maxChars) {
        current += token;
        continue;
      }

      if (current.length > 0) {
        result.push(Str.replace(current, /[ \t]+$/u, ""));
        current = "";
      }

      let offset = 0;

      while (offset < tokenChars.length) {
        const room = maxChars - Array.fromIterable(current).length;

        if (room <= 0) {
          result.push(current);
          current = "";
          continue;
        }

        const take = Math.min(room, tokenChars.length - offset);
        current += Array.join(tokenChars.slice(offset, offset + take), "");
        offset += take;

        if (offset < tokenChars.length) {
          result.push(current);
          current = "";
        }
      }
    }

    result.push(current);
  }

  return result.length > 0 ? result : [""];
};

const padCell = (value: string, width: number, align: Doc.Alignment, charWidth: number): string => {
  const chars = Array.fromIterable(value);
  const maxChars = Math.floor(width / charWidth);
  const clipped = Array.join(chars.slice(0, maxChars), "");
  const padding = Math.max(0, width - chars.slice(0, maxChars).length * charWidth);

  if (align === "right") {
    return `${Str.repeat(" ", padding)}${clipped}`;
  }

  if (align === "center") {
    const left = Math.floor(padding / 2);

    return `${Str.repeat(" ", left)}${clipped}${Str.repeat(" ", padding - left)}`;
  }

  return `${clipped}${Str.repeat(" ", padding)}`;
};

const writeColumns = (state: WalkerState, columns: ReadonlyArray<Doc.ColumnSpec>): Result<null> => {
  if (columns.length === 0) {
    return done;
  }

  if (state.cursor > 0) {
    writeNewline(state);
  }

  const protocol = state.protocol.protocol;
  const charWidth = state.style.width;
  const widths: Array<number> = [];
  let fixedWidth = 0;
  let flexibleCount = 0;

  for (const column of columns) {
    if (column.width === undefined) {
      widths.push(0);
      flexibleCount += 1;
      continue;
    }

    if (!Number.isInteger(column.width) || column.width < 1) {
      return fail(protocol, "Column width must be a positive integer");
    }

    widths.push(column.width);
    fixedWidth += column.width;
  }

  if (flexibleCount > 0) {
    const remaining = state.width - fixedWidth;

    if (remaining < flexibleCount) {
      return fail(protocol, "Columns exceed the paper width");
    }

    const base = Math.floor(remaining / flexibleCount);
    const extra = remaining % flexibleCount;
    let flexibleIndex = 0;

    for (let index = 0; index < widths.length; index += 1) {
      if (widths[index] !== 0) {
        continue;
      }

      widths[index] = base + (flexibleIndex < extra ? 1 : 0);
      flexibleIndex += 1;
    }
  } else if (fixedWidth > state.width) {
    return fail(protocol, "Columns exceed the paper width");
  }

  const totalWidth = Array.reduce(widths, 0, (sum, width) => sum + width);
  const cellLines: Array<ReadonlyArray<string>> = [];

  for (let index = 0; index < columns.length; index += 1) {
    const column = columns[index];

    if (column === undefined) {
      continue;
    }

    const width = widths[index] ?? 1;
    const maxChars = Math.floor(width / charWidth);

    if (maxChars < 1) {
      if (column.text.length > 0) {
        return fail(protocol, "Column is too narrow for the text size");
      }

      cellLines.push([""]);
      continue;
    }

    cellLines.push(wrapColumnText(column.text, maxChars));
  }

  const rowCount = Array.reduce(cellLines, 0, (max, lines) => Math.max(max, lines.length));

  for (let row = 0; row < rowCount; row += 1) {
    let line = "";

    for (let index = 0; index < columns.length; index += 1) {
      const column = columns[index];

      if (column === undefined) {
        continue;
      }

      const alignResult = resolveAlignment(protocol, column.align ?? "left");

      if (!alignResult.ok) {
        return alignResult;
      }

      const cell = cellLines[index]?.[row] ?? "";
      const width = widths[index] ?? 1;
      line += padCell(cell, width, alignResult.value, charWidth);
    }

    if (totalWidth < state.width) {
      const padding = state.width - totalWidth;

      if (state.align === "center") {
        line = `${Str.repeat(" ", Math.floor(padding / 2))}${line}`;
      } else if (state.align === "right") {
        line = `${Str.repeat(" ", padding)}${line}`;
      }
    }

    const emitted = emitText(state, line);

    if (!emitted.ok) {
      return emitted;
    }

    state.cursor = state.width;
    writeNewline(state);
  }

  return done;
};

const writeBlock = (
  state: WalkerState,
  build: () => Result<ReadonlyArray<number>>,
): Result<null> => {
  if (state.cursor > 0) {
    writeNewline(state);
  }

  const payload = build();

  if (!payload.ok) {
    return payload;
  }

  append(state.out, payload.value);
  state.cursor = state.width;

  return done;
};

const encodeNode = (state: WalkerState, doc: Doc.Doc): Result<null> =>
  Match.value(doc).pipe(
    Match.tag("Empty", () => done),
    Match.tag("Text", (node) => writeText(state, node.value)),
    Match.tag("Line", (node) => {
      const emitted = writeText(state, node.value);

      if (!emitted.ok) {
        return emitted;
      }

      writeNewline(state);

      return done;
    }),
    Match.tag("Columns", (node) => writeColumns(state, node.columns)),
    Match.tag("Rule", (node) => writeRule(state, node.char)),
    Match.tag("Feed", (node) => writeFeed(state, node.lines)),
    Match.tag("Align", (node) => {
      const alignResult = resolveAlignment(state.protocol.protocol, node.align);

      if (!alignResult.ok) {
        return alignResult;
      }

      const previous = state.align;
      const next = alignResult.value;

      if (next !== previous) {
        state.align = next;
        append(state.out, state.protocol.alignment(next));
      }

      const inner = encodeNode(state, node.doc);

      if (!inner.ok) {
        return inner;
      }

      if (next !== previous) {
        state.align = previous;
        append(state.out, state.protocol.alignment(previous));
      }

      return done;
    }),
    Match.tag("Style", (node) => {
      const styleResult = resolveStyle(state.protocol.protocol, state.style, node.style);

      if (!styleResult.ok) {
        return styleResult;
      }

      const previous = state.style;
      const next = styleResult.value;
      append(state.out, styleTransition(state.protocol, previous, next));
      state.style = next;

      const inner = encodeNode(state, node.doc);

      if (!inner.ok) {
        return inner;
      }

      append(state.out, styleTransition(state.protocol, next, previous));
      state.style = previous;

      return done;
    }),
    Match.tag("Concat", (node) => {
      for (const child of node.docs) {
        const inner = encodeNode(state, child);

        if (!inner.ok) {
          return inner;
        }
      }

      return done;
    }),
    Match.tag("Barcode", (node) =>
      writeBlock(state, () => state.protocol.barcode(node.data, node.options)),
    ),
    Match.tag("QrCode", (node) =>
      writeBlock(state, () => state.protocol.qrCode(node.data, node.options)),
    ),
    Match.tag("RasterImage", (node) =>
      writeBlock(state, () => state.protocol.rasterImage(node.image, node.options)),
    ),
    Match.tag("Cut", (node) => {
      const modeResult = resolveCutMode(state.protocol.protocol, node.mode);

      if (!modeResult.ok) {
        return modeResult;
      }

      const payload = state.protocol.cut(modeResult.value, node.feed);

      if (!payload.ok) {
        return payload;
      }

      if (state.cursor > 0) {
        writeNewline(state);
      }

      append(state.out, payload.value);
      state.cursor = state.width;

      return done;
    }),
    Match.tag("CashDrawerPulse", (node) => {
      if (node.pin !== 0 && node.pin !== 1) {
        return fail<null>(state.protocol.protocol, "Cash drawer pin must be 0 or 1");
      }

      append(state.out, state.protocol.cashDrawerPulse(node.pin));

      return done;
    }),
    Match.tag("Beep", (node) => {
      const payload = state.protocol.beep(node.count);

      if (!payload.ok) {
        return payload;
      }

      append(state.out, payload.value);

      return done;
    }),
    Match.orElse(() => fail<null>(state.protocol.protocol, "Unsupported document node")),
  );

export const encodeDocument = (
  protocol: ProtocolEncoder,
  doc: Doc.Doc,
  options?: EncodeOptions,
): Result<Uint8Array> => {
  const widthResult = resolveWidth(protocol.protocol, protocol.defaultWidth, options?.width);

  if (!widthResult.ok) {
    return widthResult;
  }

  const codepageResult = resolveCodepage(protocol.protocol, options?.codepage);

  if (!codepageResult.ok) {
    return codepageResult;
  }

  const out: Array<number> = [];

  const state: WalkerState = {
    protocol,
    width: widthResult.value,
    codepage: codepageResult.value,
    out,
    align: "left",
    style: {
      bold: false,
      underline: false,
      invert: false,
      width: 1,
      height: 1,
    },
    cursor: 0,
  };

  append(out, protocol.init);
  append(out, protocol.codepage(state.codepage));

  const encoded = encodeNode(state, doc);

  if (!encoded.ok) {
    return encoded;
  }

  return ok(Uint8Array.from(out));
};

const isPrintableAscii = (value: string): boolean => {
  for (const char of value) {
    const code = codePoint(char);

    if (code < 0x20 || code > 0x7e) {
      return false;
    }
  }

  return true;
};

const isDigits = (value: string): boolean => {
  for (const char of value) {
    const code = codePoint(char);

    if (code < 0x30 || code > 0x39) {
      return false;
    }
  }

  return true;
};

const validateCode128Data = (protocol: ProtocolName, data: string): Result<null> => {
  if (data.length === 0) {
    return fail(protocol, "CODE128 barcode data must not be empty");
  }

  if (data.length > 253) {
    return fail(protocol, "CODE128 barcode data is too long");
  }

  if (!isPrintableAscii(data)) {
    return fail(protocol, "CODE128 barcode data must contain printable ASCII characters");
  }

  if (Str.startsWith(data, "{")) {
    const prefix = Str.slice(data, 0, 2);

    if (data.length < 3 || (prefix !== "{A" && prefix !== "{B" && prefix !== "{C")) {
      return fail(protocol, "CODE128 data must start with {A, {B, or {C");
    }
  }

  return done;
};

const validateGtinData = (
  protocol: ProtocolName,
  data: string,
  expectedLength: number,
  label: string,
): Result<null> => {
  if (data.length !== expectedLength || !isDigits(data)) {
    return fail(protocol, `${label} barcode data must contain exactly ${expectedLength} digits`);
  }

  if (!CheckDigit.verifyGtinCheckDigit(data)) {
    const expected = CheckDigit.computeGtinCheckDigit(Str.slice(data, 0, -1));
    const actual = Str.slice(data, -1);

    return fail(
      protocol,
      `${label} barcode check digit is invalid (expected ${expected}, got ${actual})`,
    );
  }

  return done;
};

const validateUpcEData = (protocol: ProtocolName, data: string): Result<null> => {
  if (!isDigits(data)) {
    return fail(protocol, "UPC-E barcode data must contain only digits");
  }

  if (data.length !== 6 && data.length !== 8) {
    return fail(protocol, "UPC-E barcode data must contain 6 or 8 digits");
  }

  if (!UpcA.isValidUpcE(data)) {
    return fail(protocol, "UPC-E barcode data has an invalid check digit or number system");
  }

  return done;
};

const validateCode39Data = (protocol: ProtocolName, data: string): Result<null> => {
  if (!Code39.isValid(data)) {
    return fail(protocol, "CODE39 barcode data must contain only valid CODE39 characters");
  }

  return done;
};

const validateItf14Data = (protocol: ProtocolName, data: string): Result<null> => {
  if (!isDigits(data)) {
    return fail(protocol, "ITF-14 barcode data must contain only digits");
  }

  if (data.length !== 13 && data.length !== 14) {
    return fail(protocol, "ITF-14 barcode data must contain 13 or 14 digits");
  }

  if (data.length === 14 && !CheckDigit.verifyGtinCheckDigit(data)) {
    const expected = CheckDigit.computeGtinCheckDigit(Str.slice(data, 0, -1));
    const actual = Str.slice(data, -1);

    return fail(
      protocol,
      `ITF-14 barcode check digit is invalid (expected ${expected}, got ${actual})`,
    );
  }

  return done;
};

export const validateBarcodeData = (
  protocol: ProtocolName,
  data: string,
  symbology: Doc.BarcodeSymbology,
): Result<null> => {
  switch (symbology) {
    case "code128":
      return validateCode128Data(protocol, data);
    case "ean13":
      return validateGtinData(protocol, data, 13, "EAN-13");
    case "ean8":
      return validateGtinData(protocol, data, 8, "EAN-8");
    case "upca":
      return validateGtinData(protocol, data, 12, "UPC-A");
    case "upce":
      return validateUpcEData(protocol, data);
    case "code39":
      return validateCode39Data(protocol, data);
    case "itf14":
      return validateItf14Data(protocol, data);
    default:
      return fail(protocol, "Unsupported barcode symbology");
  }
};

interface NormalizedCode128 {
  readonly data: string;
  readonly mode?: "A" | "B" | "C";
}

const normalizeCode128 = (data: string): NormalizedCode128 => {
  if (!Str.startsWith(data, "{")) {
    return { data };
  }

  const prefix = Str.slice(data, 0, 2);

  if (prefix === "{A") {
    return { data: Str.slice(data, 2), mode: "A" };
  }

  if (prefix === "{B") {
    return { data: Str.slice(data, 2), mode: "B" };
  }

  if (prefix === "{C") {
    return { data: Str.slice(data, 2), mode: "C" };
  }

  return { data };
};

const encodeCode128Result = (data: string): EResult.Result<BitRun, BarcodeError> => {
  const normalized = normalizeCode128(data);

  return Code128.encodeResult(
    normalized.data,
    normalized.mode === undefined ? undefined : { mode: normalized.mode },
  );
};

export const encodeBarcodeResult = (
  data: string,
  symbology: Doc.BarcodeSymbology,
): EResult.Result<BitRun, BarcodeError> =>
  Match.value(symbology).pipe(
    Match.when("code128", () => encodeCode128Result(data)),
    Match.when("ean13", () => Ean13.encodeResult(data)),
    Match.when("ean8", () => Ean8.encodeResult(data)),
    Match.when("upca", () => UpcA.encodeResult(data)),
    Match.when("upce", () => UpcA.encodeUpcEResult(data)),
    Match.when("code39", () => Code39.encodeResult(data)),
    Match.when("itf14", () => Itf14.encodeResult(data)),
    Match.exhaustive,
  );

const barcodeErrorMessage = (error: BarcodeError): string =>
  Match.value(error).pipe(
    Match.tag("InvalidBarcodeDataError", (value) => value.reason),
    Match.tag(
      "InvalidCheckDigitError",
      (value) =>
        `${value.symbology} check digit is invalid (expected ${value.expected}, got ${value.actual})`,
    ),
    Match.tag("QrCapacityError", (value) => value.reason),
    Match.tag("InvalidGs1DataError", (value) => value.reason),
    Match.exhaustive,
  );

const encodeBarcodeRun = (
  protocol: ProtocolName,
  data: string,
  symbology: Doc.BarcodeSymbology,
): Result<BitRun> => {
  const encoded = encodeBarcodeResult(data, symbology);

  if (EResult.isFailure(encoded)) {
    return fail(protocol, barcodeErrorMessage(encoded.failure));
  }

  return ok(encoded.success);
};

const unpackBitmapPixels = (
  width: number,
  height: number,
  data: Uint8Array,
): ReadonlyArray<number> => {
  const widthBytes = Math.ceil(width / 8);
  const pixels: Array<number> = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const byte = data[y * widthBytes + Math.floor(x / 8)] ?? 0;
      const bit = (byte >> (7 - (x % 8))) & 1;

      pixels.push(bit);
    }
  }

  return pixels;
};

const packedToRasterImage = (
  protocol: ProtocolName,
  bitmap: Render.RasterBitmap,
): Result<Doc.RasterImageData> => {
  const pixelCount = bitmap.width * bitmap.height;

  if (pixelCount > 10000000) {
    return fail(protocol, "Raster image is too large");
  }

  return ok({
    width: bitmap.width,
    height: bitmap.height,
    pixels: unpackBitmapPixels(bitmap.width, bitmap.height, bitmap.data),
  });
};

export const barcodeRasterImage = (
  protocol: ProtocolName,
  data: string,
  options: Doc.BarcodeOptions,
): Result<Doc.RasterImageData> => {
  const validated = validateBarcodeData(protocol, data, options.symbology);

  if (!validated.ok) {
    return validated;
  }

  const height = resolveBarcodeHeight(protocol, options);

  if (!height.ok) {
    return height;
  }

  const width = resolveBarcodeWidth(protocol, options);

  if (!width.ok) {
    return width;
  }

  const encoded = encodeBarcodeRun(protocol, data, options.symbology);

  if (!encoded.ok) {
    return encoded;
  }

  const bitmap = Render.bitRunToRaster(encoded.value, {
    moduleWidth: Math.max(1, width.value - 1),
    height: height.value,
    quietZone: 10,
  });

  return packedToRasterImage(protocol, bitmap);
};

export const qrCodeRasterImage = (
  protocol: ProtocolName,
  data: string,
  options: Doc.QrCodeOptions,
): Result<Doc.RasterImageData> => {
  const request = resolveQrRequest(protocol, data, options);

  if (!request.ok) {
    return request;
  }

  if (request.value.model !== 2) {
    return fail(protocol, "QR model requires native rendering");
  }

  const encoded = Qr.encodeTextResult(data, {
    errorCorrection: request.value.errorCorrection,
  });

  if (EResult.isFailure(encoded)) {
    return fail(protocol, encoded.failure.reason);
  }

  const bitmap = Render.qrMatrixToRaster(encoded.success, {
    moduleSize: request.value.size,
    quietZone: 4,
  });

  return packedToRasterImage(protocol, bitmap);
};

export const resolveBarcodeHeight = (
  protocol: ProtocolName,
  options: Doc.BarcodeOptions,
): Result<number> => {
  const height = options.height ?? 60;

  if (!Number.isInteger(height) || height < 1 || height > 255) {
    return fail(protocol, "Barcode height must be an integer between 1 and 255");
  }

  return ok(height);
};

export const resolveBarcodeWidth = (
  protocol: ProtocolName,
  options: Doc.BarcodeOptions,
): Result<number> => {
  const width = options.width ?? 3;

  if (!Number.isInteger(width) || width < 2 || width > 6) {
    return fail(protocol, "Barcode width must be an integer between 2 and 6");
  }

  return ok(width);
};

export const resolveBarcodeTextPosition = (
  protocol: ProtocolName,
  options: Doc.BarcodeOptions,
): Result<"off" | "above" | "below" | "both"> => {
  if (options.textPosition !== undefined) {
    switch (options.textPosition) {
      case "off":
      case "above":
      case "below":
      case "both":
        return ok(options.textPosition);
      default:
        return fail(protocol, "Unsupported barcode text position");
    }
  }

  return ok(options.showText === true ? "below" : "off");
};

export const resolveBarcodeHriFont = (
  protocol: ProtocolName,
  options: Doc.BarcodeOptions,
): Result<"A" | "B"> => {
  const font = options.hriFont ?? "A";

  if (font === "A" || font === "B") {
    return ok(font);
  }

  return fail(protocol, "Unsupported barcode HRI font");
};

export const resolveQrRequest = (
  protocol: ProtocolName,
  data: string,
  options: Doc.QrCodeOptions,
): Result<QrRequest> => {
  if (data.length === 0) {
    return fail(protocol, "QR code data must not be empty");
  }

  const bytes = encodeUtf8(data);

  if (bytes.length > 65532) {
    return fail(protocol, "QR code data is too long");
  }

  const size = options.size ?? 6;

  if (!Number.isInteger(size) || size < 1 || size > 16) {
    return fail(protocol, "QR code size must be an integer between 1 and 16");
  }

  const errorCorrection = options.errorCorrection ?? "M";

  let errorCorrectionValid = true;

  switch (errorCorrection) {
    case "L":
    case "M":
    case "Q":
    case "H":
      break;
    default:
      errorCorrectionValid = false;
  }

  if (!errorCorrectionValid) {
    return fail(protocol, "Unsupported QR code error correction");
  }

  const model = options.model ?? 2;

  if (model !== 1 && model !== 2 && model !== "micro") {
    return fail(protocol, "Unsupported QR code model");
  }

  return ok({ bytes, size, errorCorrection, model });
};

const validatePixels = (pixels: ReadonlyArray<number>): boolean => {
  for (const pixel of pixels) {
    if (!Number.isFinite(pixel)) {
      return false;
    }
  }

  return true;
};

const isBitPixels = (pixels: ReadonlyArray<number>): boolean => {
  for (const pixel of pixels) {
    if (pixel !== 0 && pixel !== 1) {
      return false;
    }
  }

  return true;
};

export const validateRasterImage = (
  protocol: ProtocolName,
  image: Doc.RasterImageData,
): Result<ValidatedImage> => {
  const { width, height, pixels } = image;

  if (!Number.isInteger(width) || width < 1 || width > 65535) {
    return fail(protocol, "Raster image width must be a positive integer");
  }

  if (!Number.isInteger(height) || height < 1 || height > 65535) {
    return fail(protocol, "Raster image height must be a positive integer");
  }

  const monoLength = width * height;
  const rgbaLength = monoLength * 4;

  if (monoLength > 10000000) {
    return fail(protocol, "Raster image is too large");
  }

  if (pixels.length !== monoLength && pixels.length !== rgbaLength) {
    return fail(
      protocol,
      "Raster image pixel count must equal width * height or width * height * 4",
    );
  }

  if (!validatePixels(pixels)) {
    return fail(protocol, "Raster image pixels must be finite numbers");
  }

  const rgba = pixels.length === rgbaLength;
  const bit = !rgba && isBitPixels(pixels);

  return ok({ width, height, pixels, rgba, bit });
};

export const isBlackDot = (image: ValidatedImage, x: number, y: number): boolean => {
  const index = y * image.width + x;

  if (image.rgba) {
    const base = index * 4;
    const red = image.pixels[base] ?? 0;
    const green = image.pixels[base + 1] ?? 0;
    const blue = image.pixels[base + 2] ?? 0;
    const alpha = (image.pixels[base + 3] ?? 0) / 255;

    if (alpha === 0) {
      return false;
    }

    const background = 255 * (1 - alpha);

    const luminance =
      ((red * alpha + background) * 299 +
        (green * alpha + background) * 587 +
        (blue * alpha + background) * 114) /
      1000;

    return luminance < 128;
  }

  const pixel = image.pixels[index] ?? 0;

  if (image.bit) {
    return pixel !== 0;
  }

  return pixel < 128;
};

export const resolveBeepCount = (protocol: ProtocolName, count: number): Result<number> => {
  if (!Number.isInteger(count) || count < 0 || count > 255) {
    return fail(protocol, "Beep count must be an integer between 0 and 255");
  }

  return ok(count);
};
