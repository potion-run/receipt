import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { BarcodeError } from "./Error.ts";
import { InvalidBarcodeDataError } from "./Error.ts";
import { BitRun } from "./Model.ts";

export interface Code128Options {
  readonly mode?: "auto" | "A" | "B" | "C";
  readonly ean128?: boolean;
  readonly text?: string;
}

type Code128Set = 0 | 1 | 2;

type Code128Mode = "auto" | "A" | "B" | "C";

interface EncodedTail {
  readonly result: string;
  readonly checksum: number;
}

interface DataSuccess {
  readonly ok: true;
  readonly encodedData: string;
  readonly symbology: "code128" | "code128a" | "code128b" | "code128c";
}

interface DataFailure {
  readonly ok: false;
  readonly error: BarcodeError;
}

type DataResult = DataSuccess | DataFailure;

const SET_A: Code128Set = 0;

const SET_B: Code128Set = 1;

const SET_C: Code128Set = 2;

const SHIFT_INDEX = 98;

const START_A_INDEX = 103;

const START_B_INDEX = 104;

const START_C_INDEX = 105;

const STOP_INDEX = 106;

const MODULO = 103;

const FNC1_CHAR_CODE = 207;

const START_A_CHAR = String.fromCharCode(208);

const START_B_CHAR = String.fromCharCode(209);

const START_C_CHAR = String.fromCharCode(210);

const A_RANGE = "\\x00-\\x5F\\xC8-\\xCF";

const B_RANGE = "\\x20-\\x7F\\xC8-\\xCF";

const C_RANGE = "\\xCF*[0-9]{2}\\xCF*";

const AUTO_RANGE = "\\x00-\\x7F\\xC8-\\xD3";

const autoPattern = new RegExp(`^[${AUTO_RANGE}]+$`);

const aPattern = new RegExp(`^[${A_RANGE}]+$`);

const bPattern = new RegExp(`^[${B_RANGE}]+$`);

const cPattern = new RegExp(`^(${C_RANGE})+$`);

const bars: ReadonlyArray<number> = [
  11011001100, 11001101100, 11001100110, 10010011000, 10010001100, 10001001100, 10011001000,
  10011000100, 10001100100, 11001001000, 11001000100, 11000100100, 10110011100, 10011011100,
  10011001110, 10111001100, 10011101100, 10011100110, 11001110010, 11001011100, 11001001110,
  11011100100, 11001110100, 11101101110, 11101001100, 11100101100, 11100100110, 11101100100,
  11100110100, 11100110010, 11011011000, 11011000110, 11000110110, 10100011000, 10001011000,
  10001000110, 10110001000, 10001101000, 10001100010, 11010001000, 11000101000, 11000100010,
  10110111000, 10110001110, 10001101110, 10111011000, 10111000110, 10001110110, 11101110110,
  11010001110, 11000101110, 11011101000, 11011100010, 11011101110, 11101011000, 11101000110,
  11100010110, 11101101000, 11101100010, 11100011010, 11101111010, 11001000010, 11110001010,
  10100110000, 10100001100, 10010110000, 10010000110, 10000101100, 10000100110, 10110010000,
  10110000100, 10011010000, 10011000010, 10000110100, 10000110010, 11000010010, 11001010000,
  11110111010, 11000010100, 10001111010, 10100111100, 10010111100, 10010011110, 10111100100,
  10011110100, 10011110010, 11110100100, 11110010100, 11110010010, 11011011110, 11011110110,
  11110110110, 10101111000, 10100011110, 10001011110, 10111101000, 10111100010, 11110101000,
  11110100010, 10111011110, 10111101110, 11101011110, 11110101110, 11010000100, 11010010000,
  11010011100, 1100011101011,
];

const textCharAt = (value: string, index: number): string =>
  Option.getOrElse(Str.charAt(value, index), () => "");

const textCodeAt = (value: string, index: number): number =>
  Option.getOrElse(Str.charCodeAt(value, index), () => 0);

const getBar = (index: number): string => {
  const bar = bars[index];

  return bar === undefined ? "" : bar.toString();
};

const matchText = (value: string, pattern: RegExp): string =>
  Option.match(Str.match(value, pattern), {
    onNone: () => "",
    onSome: (match) => match[0] ?? "",
  });

const matchSetALength = (value: string): number =>
  matchText(value, new RegExp(`^[${A_RANGE}]*`)).length;

const matchSetBLength = (value: string): number =>
  matchText(value, new RegExp(`^[${B_RANGE}]*`)).length;

const matchSetC = (value: string): string => matchText(value, new RegExp(`^(${C_RANGE})*`));

const untilCHead = (value: string, range: string): Option.Option<string> =>
  Option.map(
    Str.match(value, new RegExp(`^([${range}]+?)(([0-9]{2}){2,})([^0-9]|$)`)),
    (match) => match[1] ?? "",
  );

const autoSelectFromC = (value: string): string => {
  const cMatch = matchSetC(value);

  if (cMatch.length === value.length) {
    return value;
  }

  const remaining = Str.slice(value, cMatch.length);
  const isA = matchSetALength(remaining) >= matchSetBLength(remaining);
  const switchCode = String.fromCharCode(isA ? 206 : 205);

  return `${cMatch}${switchCode}${autoSelectFromAB(remaining, isA)}`;
};

const autoSelectFromAB = (value: string, isA: boolean): string => {
  const range = isA ? A_RANGE : B_RANGE;
  const untilC = untilCHead(value, range);

  if (Option.isSome(untilC)) {
    const head = untilC.value;

    return `${head}${String.fromCharCode(204)}${autoSelectFromC(Str.slice(value, head.length))}`;
  }

  const chars = matchText(value, new RegExp(`^[${range}]+`));

  if (chars.length === value.length || chars.length === 0) {
    return value;
  }

  const switchCode = String.fromCharCode(isA ? 205 : 206);

  return `${chars}${switchCode}${autoSelectFromAB(Str.slice(value, chars.length), !isA)}`;
};

const collapseShift = (value: string): string => {
  for (let index = 0; index <= value.length - 3; index += 1) {
    const before = textCodeAt(value, index);
    const after = textCodeAt(value, index + 2);

    if ((before === 205 || before === 206) && (after === 205 || after === 206)) {
      const middle = textCharAt(value, index + 1);

      return `${Str.slice(value, 0, index)}${String.fromCharCode(203)}${middle}${Str.slice(value, index + 3)}`;
    }
  }

  return value;
};

const autoSelectModes = (value: string): string => {
  const cLength = matchSetC(value).length;

  if (cLength >= 2) {
    return collapseShift(`${START_C_CHAR}${autoSelectFromC(value)}`);
  }

  const isA = matchSetALength(value) > matchSetBLength(value);
  const start = isA ? START_A_CHAR : START_B_CHAR;

  return collapseShift(`${start}${autoSelectFromAB(value, isA)}`);
};

const symbologyFor = (mode: Code128Mode): DataSuccess["symbology"] => {
  switch (mode) {
    case "auto":
      return "code128";
    case "A":
      return "code128a";
    case "B":
      return "code128b";
    case "C":
      return "code128c";
    default:
      return "code128";
  }
};

const failData = (symbology: DataSuccess["symbology"], reason: string): DataFailure => ({
  ok: false,
  error: InvalidBarcodeDataError.make({ symbology, reason }),
});

const resolveData = (data: string, options?: Code128Options): DataResult => {
  const mode = options?.mode ?? "auto";
  const symbology = symbologyFor(mode);

  switch (mode) {
    case "A":
      if (!aPattern.test(data)) {
        return failData(symbology, "CODE128A data contains unsupported characters");
      }

      return { ok: true, encodedData: `${START_A_CHAR}${data}`, symbology };
    case "B":
      if (!bPattern.test(data)) {
        return failData(symbology, "CODE128B data contains unsupported characters");
      }

      return { ok: true, encodedData: `${START_B_CHAR}${data}`, symbology };
    case "C":
      if (!cPattern.test(data)) {
        return failData(symbology, "CODE128C data must be digit pairs");
      }

      return { ok: true, encodedData: `${START_C_CHAR}${data}`, symbology };
    case "auto":
    default:
      if (!autoPattern.test(data)) {
        return failData(symbology, "CODE128 data contains unsupported characters");
      }

      return { ok: true, encodedData: autoSelectModes(data), symbology };
  }
};

const setForStart = (startIndex: number): Option.Option<Code128Set> => {
  if (startIndex === START_A_INDEX) {
    return Option.some(SET_A);
  }

  if (startIndex === START_B_INDEX) {
    return Option.some(SET_B);
  }

  if (startIndex === START_C_INDEX) {
    return Option.some(SET_C);
  }

  return Option.none();
};

const swapSet = (index: number): Option.Option<Code128Set> => {
  if (index === 101) {
    return Option.some(SET_A);
  }

  if (index === 100) {
    return Option.some(SET_B);
  }

  if (index === 99) {
    return Option.some(SET_C);
  }

  return Option.none();
};

const correctIndex = (bytes: ReadonlyArray<number>, set: Code128Set): number => {
  const first = bytes[0] ?? 0;

  if (set === SET_A) {
    return first < 32 ? first + 64 : first - 32;
  }

  if (set === SET_B) {
    return first - 32;
  }

  const second = bytes[1] ?? 0;

  return (first - 48) * 10 + second - 48;
};

const combine = (index: number, tail: EncodedTail, pos: number): EncodedTail => ({
  result: getBar(index) + tail.result,
  checksum: index * pos + tail.checksum,
});

const applyShift = (
  remaining: ReadonlyArray<number>,
  shiftIndex: number,
  set: Code128Set,
): ReadonlyArray<number> => {
  if ((set !== SET_A && set !== SET_B) || shiftIndex !== SHIFT_INDEX) {
    return remaining;
  }

  const next = remaining[0];

  if (next === undefined) {
    return remaining;
  }

  const converted = set === SET_A ? (next > 95 ? next - 96 : next) : next < 32 ? next + 96 : next;

  if (converted === next) {
    return remaining;
  }

  const copy = remaining.slice();

  copy[0] = converted;

  return copy;
};

const encodeSpecial = (
  bytes: ReadonlyArray<number>,
  first: number,
  pos: number,
  set: Code128Set,
): EncodedTail => {
  const index = first - 105;
  const remaining = bytes.slice(1);
  const swapped = swapSet(index);

  if (Option.isSome(swapped)) {
    return combine(index, encodeNext(remaining, pos + 1, swapped.value), pos);
  }

  const prepared = applyShift(remaining, index, set);

  return combine(index, encodeNext(prepared, pos + 1, set), pos);
};

const encodeRegular = (bytes: ReadonlyArray<number>, pos: number, set: Code128Set): EncodedTail => {
  const index = correctIndex(bytes, set);
  const consumed = set === SET_C ? 2 : 1;
  const tail = encodeNext(bytes.slice(consumed), pos + 1, set);

  return combine(index, tail, pos);
};

const encodeNext = (bytes: ReadonlyArray<number>, pos: number, set: Code128Set): EncodedTail => {
  if (bytes.length === 0) {
    return { result: "", checksum: 0 };
  }

  const first = bytes[0] ?? 0;

  if (first >= 200) {
    return encodeSpecial(bytes, first, pos, set);
  }

  return encodeRegular(bytes, pos, set);
};

const toBytes = (value: string): ReadonlyArray<number> => {
  const bytes: Array<number> = [];

  for (let index = 0; index < value.length; index += 1) {
    bytes.push(textCodeAt(value, index));
  }

  return bytes;
};

const stripNonPrintable = (value: string): string => Str.replace(value, /[^\x20-\x7E]/gu, "");

const encodeRawResult = (
  encodedData: string,
  symbology: DataSuccess["symbology"],
  options?: Code128Options,
): Result.Result<string, BarcodeError> => {
  const bytes = toBytes(encodedData);
  const startIndex = (bytes[0] ?? 0) - 105;
  const startSet = setForStart(startIndex);

  if (Option.isNone(startSet)) {
    return Result.fail(
      InvalidBarcodeDataError.make({
        symbology,
        reason: "CODE128 encoding does not start with a start character",
      }),
    );
  }

  const payload = bytes.slice(1);

  if (options?.ean128 === true) {
    payload.unshift(FNC1_CHAR_CODE);
  }

  const tail = encodeNext(payload, 1, startSet.value);
  const checksumIndex = (tail.checksum + startIndex) % MODULO;
  const bits = `${getBar(startIndex)}${tail.result}${getBar(checksumIndex)}${getBar(STOP_INDEX)}`;

  return Result.succeed(bits);
};

export const encodeResult = (
  data: string,
  options?: Code128Options,
): Result.Result<BitRun, BarcodeError> => {
  const resolved = resolveData(data, options);

  if (!resolved.ok) {
    return Result.fail(resolved.error);
  }

  return Result.map(encodeRawResult(resolved.encodedData, resolved.symbology, options), (bits) =>
    BitRun.make({
      symbology: resolved.symbology,
      bits,
      text: options?.text ?? stripNonPrintable(data),
    }),
  );
};

export const encode = (
  data: string,
  options?: Code128Options,
): Effect.Effect<BitRun, BarcodeError> => Effect.fromResult(encodeResult(data, options));

export const isValid = (data: string, options?: Code128Options): boolean =>
  resolveData(data, options).ok;
