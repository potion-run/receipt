import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { computeGtinCheckDigit, ensureGtinCheckDigit } from "./CheckDigit.ts";
import type { BarcodeError } from "./Error.ts";
import { InvalidBarcodeDataError, InvalidCheckDigitError } from "./Error.ts";
import { BitRun } from "./Model.ts";

export interface Ean13Options {
  readonly text?: string;
}

interface DataSuccess {
  readonly ok: true;
  readonly value: string;
}

interface DataFailure {
  readonly ok: false;
  readonly error: BarcodeError;
}

type DataResult = DataSuccess | DataFailure;

const symbology = "ean13";

const sideBits = "101";

const middleBits = "01010";

const guardIndices: ReadonlyArray<number> = [0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94];

const lCodes: ReadonlyArray<string> = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
];

const gCodes: ReadonlyArray<string> = [
  "0100111",
  "0110011",
  "0011011",
  "0100001",
  "0011101",
  "0111001",
  "0000101",
  "0010001",
  "0001001",
  "0010111",
];

const rCodes: ReadonlyArray<string> = [
  "1110010",
  "1100110",
  "1101100",
  "1000010",
  "1011100",
  "1001110",
  "1010000",
  "1000100",
  "1001000",
  "1110100",
];

const structures: ReadonlyArray<string> = [
  "LLLLLL",
  "LLGLGG",
  "LLGGLG",
  "LLGGGL",
  "LGLLGG",
  "LGGLLG",
  "LGGGLL",
  "LGLGLG",
  "LGLGGL",
  "LGGLGL",
];

const digitsPattern = /^[0-9]+$/u;

const failData = (reason: string): DataFailure => ({
  ok: false,
  error: InvalidBarcodeDataError.make({ symbology, reason }),
});

const resolveData = (data: string): DataResult => {
  if (!digitsPattern.test(data)) {
    return failData("EAN-13 data must contain only digits");
  }

  if (data.length === 12) {
    return { ok: true, value: ensureGtinCheckDigit(data) };
  }

  if (data.length === 13) {
    const payload = Str.slice(data, 0, 12);
    const expected = computeGtinCheckDigit(payload);
    const actual = Str.slice(data, 12);

    if (expected !== actual) {
      return {
        ok: false,
        error: InvalidCheckDigitError.make({ symbology, expected, actual }),
      };
    }

    return { ok: true, value: data };
  }

  return failData("EAN-13 requires 12 or 13 digits");
};

const codeFor = (digit: string, codes: ReadonlyArray<string>): string => {
  const index = Number.parseInt(digit, 10);

  return codes[index] ?? "";
};

const textCharAt = (value: string, index: number): string =>
  Option.getOrElse(Str.charAt(value, index), () => "");

const encodeLeft = (digits: string, structure: string): string => {
  let result = "";

  for (let index = 0; index < digits.length; index += 1) {
    const char = textCharAt(digits, index);
    const structureChar = textCharAt(structure, index);
    const codes = structureChar === "L" ? lCodes : gCodes;

    result += codeFor(char, codes);
  }

  return result;
};

const encodeRight = (digits: string): string => {
  let result = "";

  for (const char of digits) {
    result += codeFor(char, rCodes);
  }

  return result;
};

const encodeBits = (data: string): string => {
  const firstDigit = textCharAt(data, 0);
  const firstIndex = Number.parseInt(firstDigit, 10);
  const structure = structures[firstIndex] ?? "LLLLLL";
  const left = encodeLeft(Str.slice(data, 1, 7), structure);
  const right = encodeRight(Str.slice(data, 7, 13));

  return `${sideBits}${left}${middleBits}${right}${sideBits}`;
};

export const encodeResult = (
  data: string,
  options?: Ean13Options,
): Result.Result<BitRun, BarcodeError> => {
  const resolved = resolveData(data);

  if (!resolved.ok) {
    return Result.fail(resolved.error);
  }

  return Result.succeed(
    BitRun.make({
      symbology,
      bits: encodeBits(resolved.value),
      text: options?.text ?? resolved.value,
      guardIndices,
    }),
  );
};

export const encode = (data: string, options?: Ean13Options): Effect.Effect<BitRun, BarcodeError> =>
  Effect.fromResult(encodeResult(data, options));

export const isValid = (data: string, _options?: Ean13Options): boolean => resolveData(data).ok;
