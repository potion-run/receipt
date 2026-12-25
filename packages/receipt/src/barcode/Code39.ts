import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { BarcodeError } from "./Error.ts";
import { InvalidBarcodeDataError } from "./Error.ts";
import { BitRun } from "./Model.ts";

export interface Code39Options {
  readonly mod43?: boolean;
  readonly text?: string;
}

const symbology = "code39";

const characters: ReadonlyArray<string> = [
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
  "K",
  "L",
  "M",
  "N",
  "O",
  "P",
  "Q",
  "R",
  "S",
  "T",
  "U",
  "V",
  "W",
  "X",
  "Y",
  "Z",
  "-",
  ".",
  " ",
  "$",
  "/",
  "+",
  "%",
  "*",
];

const encodings: ReadonlyArray<number> = [
  20957, 29783, 23639, 30485, 20951, 29813, 23669, 20855, 29789, 23645, 29975, 23831, 30533, 22295,
  30149, 24005, 21623, 29981, 23837, 22301, 30023, 23879, 30545, 22343, 30161, 24017, 21959, 30065,
  23921, 22385, 29015, 18263, 29141, 17879, 29045, 18293, 17783, 29021, 18269, 17477, 17489, 17681,
  20753, 35770,
];

const dataPattern = /^[0-9A-Z\-. $/+%]+$/u;

const encodeCharacter = (character: string): string => {
  const index = characters.indexOf(character);
  const encoding = encodings[index];

  if (encoding === undefined) {
    return "";
  }

  return encoding.toString(2);
};

export const computeCode39Mod43 = (data: string): number => {
  let checksum = 0;

  for (const character of Str.toUpperCase(data)) {
    const value = characters.indexOf(character);

    if (value >= 0) {
      checksum += value;
    }
  }

  return checksum % 43;
};

export const encodeResult = (
  data: string,
  options?: Code39Options,
): Result.Result<BitRun, BarcodeError> => {
  const normalized = Str.toUpperCase(data);

  if (!dataPattern.test(normalized)) {
    return Result.fail(
      InvalidBarcodeDataError.make({
        symbology,
        reason: "CODE39 data must contain only valid CODE39 characters",
      }),
    );
  }

  const checkCharacter =
    options?.mod43 === true ? (characters[computeCode39Mod43(normalized)] ?? "") : "";

  const encodedData = `${normalized}${checkCharacter}`;
  let bits = encodeCharacter("*");

  for (const character of encodedData) {
    bits += `${encodeCharacter(character)}0`;
  }

  bits += encodeCharacter("*");

  return Result.succeed(
    BitRun.make({
      symbology,
      bits,
      text: options?.text ?? encodedData,
    }),
  );
};

export const encode = (
  data: string,
  options?: Code39Options,
): Effect.Effect<BitRun, BarcodeError> => Effect.fromResult(encodeResult(data, options));

export const isValid = (data: string, _options?: Code39Options): boolean =>
  dataPattern.test(Str.toUpperCase(data));
