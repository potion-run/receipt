import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { computeGtinCheckDigit, ensureGtinCheckDigit } from "./CheckDigit.ts";
import type { BarcodeError } from "./Error.ts";
import { InvalidBarcodeDataError, InvalidCheckDigitError } from "./Error.ts";
import { BitRun } from "./Model.ts";

export interface Ean8Options {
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

const symbology = "ean8";

const sideBits = "101";

const middleBits = "01010";

const guardIndices: ReadonlyArray<number> = [0, 1, 2, 31, 32, 33, 34, 35, 64, 65, 66];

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

const digitsPattern = /^[0-9]+$/u;

const failData = (reason: string): DataFailure => ({
  ok: false,
  error: InvalidBarcodeDataError.make({ symbology, reason }),
});

const resolveData = (data: string): DataResult => {
  if (!digitsPattern.test(data)) {
    return failData("EAN-8 data must contain only digits");
  }

  if (data.length === 7) {
    return { ok: true, value: ensureGtinCheckDigit(data) };
  }

  if (data.length === 8) {
    const payload = Str.slice(data, 0, 7);
    const expected = computeGtinCheckDigit(payload);
    const actual = Str.slice(data, 7);

    if (expected !== actual) {
      return {
        ok: false,
        error: InvalidCheckDigitError.make({ symbology, expected, actual }),
      };
    }

    return { ok: true, value: data };
  }

  return failData("EAN-8 requires 7 or 8 digits");
};

const codeFor = (digit: string, codes: ReadonlyArray<string>): string => {
  const index = Number.parseInt(digit, 10);

  return codes[index] ?? "";
};

const encodeGroup = (digits: string, codes: ReadonlyArray<string>): string => {
  let result = "";

  for (const char of digits) {
    result += codeFor(char, codes);
  }

  return result;
};

const encodeBits = (data: string): string => {
  const left = encodeGroup(Str.slice(data, 0, 4), lCodes);
  const right = encodeGroup(Str.slice(data, 4, 8), rCodes);

  return `${sideBits}${left}${middleBits}${right}${sideBits}`;
};

export const encodeResult = (
  data: string,
  options?: Ean8Options,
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

export const encode = (data: string, options?: Ean8Options): Effect.Effect<BitRun, BarcodeError> =>
  Effect.fromResult(encodeResult(data, options));

export const isValid = (data: string, _options?: Ean8Options): boolean => resolveData(data).ok;
