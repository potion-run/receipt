import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { computeGtinCheckDigit, ensureGtinCheckDigit } from "./CheckDigit.ts";
import type { BarcodeError } from "./Error.ts";
import { InvalidBarcodeDataError, InvalidCheckDigitError } from "./Error.ts";
import { BitRun } from "./Model.ts";

export interface Itf14Options {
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

const symbology = "itf14";

const startBits = "1010";

const endBits = "11101";

const digitCodes: ReadonlyArray<string> = [
  "00110",
  "10001",
  "01001",
  "11000",
  "00101",
  "10100",
  "01100",
  "00011",
  "10010",
  "01010",
];

const digitsPattern = /^[0-9]+$/u;

const failData = (reason: string): DataFailure => ({
  ok: false,
  error: InvalidBarcodeDataError.make({ symbology, reason }),
});

const resolveData = (data: string): DataResult => {
  if (!digitsPattern.test(data)) {
    return failData("ITF-14 data must contain only digits");
  }

  if (data.length === 13) {
    return { ok: true, value: ensureGtinCheckDigit(data) };
  }

  if (data.length === 14) {
    const payload = Str.slice(data, 0, 13);
    const expected = computeGtinCheckDigit(payload);
    const actual = Str.slice(data, 13);

    if (expected !== actual) {
      return {
        ok: false,
        error: InvalidCheckDigitError.make({ symbology, expected, actual }),
      };
    }

    return { ok: true, value: data };
  }

  return failData("ITF-14 requires 13 or 14 digits");
};

const textCharAt = (value: string, index: number): string =>
  Option.getOrElse(Str.charAt(value, index), () => "");

const encodePair = (pair: string): string => {
  const first = digitCodes[Number.parseInt(textCharAt(pair, 0), 10)] ?? "";
  const second = digitCodes[Number.parseInt(textCharAt(pair, 1), 10)] ?? "";
  let result = "";

  for (let index = 0; index < 5; index += 1) {
    const firstBit = textCharAt(first, index) === "1" ? "111" : "1";
    const secondBit = textCharAt(second, index) === "1" ? "000" : "0";

    result += firstBit + secondBit;
  }

  return result;
};

const encodeBits = (data: string): string => {
  let result = startBits;

  for (let index = 0; index < data.length; index += 2) {
    result += encodePair(Str.slice(data, index, index + 2));
  }

  return `${result}${endBits}`;
};

export const encodeResult = (
  data: string,
  options?: Itf14Options,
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
    }),
  );
};

export const encode = (data: string, options?: Itf14Options): Effect.Effect<BitRun, BarcodeError> =>
  Effect.fromResult(encodeResult(data, options));

export const isValid = (data: string, _options?: Itf14Options): boolean => resolveData(data).ok;
