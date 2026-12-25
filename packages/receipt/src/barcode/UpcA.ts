import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import { computeGtinCheckDigit, ensureGtinCheckDigit } from "./CheckDigit.ts";
import type { BarcodeError } from "./Error.ts";
import { InvalidBarcodeDataError, InvalidCheckDigitError } from "./Error.ts";
import { BitRun } from "./Model.ts";

export interface UpcAOptions {
  readonly text?: string;
}

export interface UpcEOptions {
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

interface UpcESuccess {
  readonly ok: true;
  readonly value: string;
  readonly middleDigits: string;
  readonly upcA: string;
}

interface UpcEResultFailure {
  readonly ok: false;
  readonly error: BarcodeError;
}

type UpcEResult = UpcESuccess | UpcEResultFailure;

const sideBits = "101";

const middleBits = "01010";

const upcAGuardIndices: ReadonlyArray<number> = [0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94];

const upcEGuardIndices: ReadonlyArray<number> = [0, 1, 2, 45, 46, 47, 48, 49, 50];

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

const expansions: ReadonlyArray<string> = [
  "XX00000XXX",
  "XX10000XXX",
  "XX20000XXX",
  "XXX00000XX",
  "XXXX00000X",
  "XXXXX00005",
  "XXXXX00006",
  "XXXXX00007",
  "XXXXX00008",
  "XXXXX00009",
];

const parities: ReadonlyArray<ReadonlyArray<string>> = [
  ["EEEOOO", "OOOEEE"],
  ["EEOEOO", "OOEOEE"],
  ["EEOOEO", "OOEEOE"],
  ["EEOOOE", "OOEEEO"],
  ["EOEEOO", "OEOOEE"],
  ["EOOEEO", "OEEOOE"],
  ["EOOOEE", "OEEEOO"],
  ["EOEOEO", "OEOEOE"],
  ["EOEOOE", "OEOEEO"],
  ["EOOEOE", "OEEOEO"],
];

const digitsPattern = /^[0-9]+$/u;

const upcEDigitsPattern = /^[0-9]{6}$/u;

const upcEFullPattern = /^[01][0-9]{7}$/u;

const upcAAllDigitsPattern = /^[0-9]{8}$/u;

const failUpcA = (reason: string): DataFailure => ({
  ok: false,
  error: InvalidBarcodeDataError.make({ symbology: "upca", reason }),
});

const failUpcE = (reason: string): UpcEResultFailure => ({
  ok: false,
  error: InvalidBarcodeDataError.make({ symbology: "upce", reason }),
});

const textCharAt = (value: string, index: number): string =>
  Option.getOrElse(Str.charAt(value, index), () => "");

const resolveUpcA = (data: string): DataResult => {
  if (!digitsPattern.test(data)) {
    return failUpcA("UPC-A data must contain only digits");
  }

  if (data.length === 11) {
    return { ok: true, value: ensureGtinCheckDigit(data) };
  }

  if (data.length === 12) {
    const payload = Str.slice(data, 0, 11);
    const expected = computeGtinCheckDigit(payload);
    const actual = Str.slice(data, 11);

    if (expected !== actual) {
      return {
        ok: false,
        error: InvalidCheckDigitError.make({ symbology: "upca", expected, actual }),
      };
    }

    return { ok: true, value: data };
  }

  return failUpcA("UPC-A requires 11 or 12 digits");
};

const expandToUpcA = (middleDigits: string, numberSystem: string): string => {
  const lastDigit = textCharAt(middleDigits, middleDigits.length - 1);
  const expansion = expansions[Number.parseInt(lastDigit, 10)] ?? "";
  let digitIndex = 0;
  let body = "";

  for (const char of expansion) {
    if (char === "X") {
      body += textCharAt(middleDigits, digitIndex);
      digitIndex += 1;
    } else {
      body += char;
    }
  }

  return ensureGtinCheckDigit(`${numberSystem}${body}`);
};

const resolveUpcE = (data: string): UpcEResult => {
  if (upcEDigitsPattern.test(data)) {
    const upcA = expandToUpcA(data, "0");
    const value = `${textCharAt(upcA, 0)}${data}${textCharAt(upcA, upcA.length - 1)}`;

    return { ok: true, value, middleDigits: data, upcA };
  }

  if (upcEFullPattern.test(data)) {
    const numberSystem = textCharAt(data, 0);
    const middleDigits = Str.slice(data, 1, 7);
    const upcA = expandToUpcA(middleDigits, numberSystem);
    const expected = textCharAt(upcA, upcA.length - 1);
    const actual = textCharAt(data, 7);

    if (expected !== actual) {
      return {
        ok: false,
        error: InvalidCheckDigitError.make({ symbology: "upce", expected, actual }),
      };
    }

    return { ok: true, value: data, middleDigits, upcA };
  }

  if (upcAAllDigitsPattern.test(data)) {
    return failUpcE("UPC-E number system must be 0 or 1");
  }

  return failUpcE("UPC-E requires 6 or 8 digits");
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

const encodeUpcABits = (data: string): string => {
  const left = encodeGroup(Str.slice(data, 0, 6), lCodes);
  const right = encodeGroup(Str.slice(data, 6, 12), rCodes);

  return `${sideBits}${left}${middleBits}${right}${sideBits}`;
};

const encodeUpcEMiddle = (middleDigits: string, upcA: string): string => {
  const numberSystem = Number.parseInt(textCharAt(upcA, 0), 10);
  const checkDigit = Number.parseInt(textCharAt(upcA, upcA.length - 1), 10);
  const parityRow = parities[checkDigit] ?? [];
  const parity = parityRow[numberSystem] ?? "";
  let result = "";

  for (let index = 0; index < middleDigits.length; index += 1) {
    const char = textCharAt(middleDigits, index);
    const codes = textCharAt(parity, index) === "O" ? lCodes : gCodes;

    result += codeFor(char, codes);
  }

  return result;
};

export const encodeResult = (
  data: string,
  options?: UpcAOptions,
): Result.Result<BitRun, BarcodeError> => {
  const resolved = resolveUpcA(data);

  if (!resolved.ok) {
    return Result.fail(resolved.error);
  }

  return Result.succeed(
    BitRun.make({
      symbology: "upca",
      bits: encodeUpcABits(resolved.value),
      text: options?.text ?? resolved.value,
      guardIndices: upcAGuardIndices,
    }),
  );
};

export const encode = (data: string, options?: UpcAOptions): Effect.Effect<BitRun, BarcodeError> =>
  Effect.fromResult(encodeResult(data, options));

export const isValid = (data: string, _options?: UpcAOptions): boolean => resolveUpcA(data).ok;

export const encodeUpcEResult = (
  data: string,
  options?: UpcEOptions,
): Result.Result<BitRun, BarcodeError> => {
  const resolved = resolveUpcE(data);

  if (!resolved.ok) {
    return Result.fail(resolved.error);
  }

  const bits = `${sideBits}${encodeUpcEMiddle(resolved.middleDigits, resolved.upcA)}010101`;

  return Result.succeed(
    BitRun.make({
      symbology: "upce",
      bits,
      text: options?.text ?? resolved.value,
      guardIndices: upcEGuardIndices,
    }),
  );
};

export const encodeUpcE = (
  data: string,
  options?: UpcEOptions,
): Effect.Effect<BitRun, BarcodeError> => Effect.fromResult(encodeUpcEResult(data, options));

export const isValidUpcE = (data: string, _options?: UpcEOptions): boolean => resolveUpcE(data).ok;
