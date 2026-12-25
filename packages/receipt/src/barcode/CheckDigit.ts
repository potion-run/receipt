import * as Option from "effect/Option";
import * as Str from "effect/String";

const digitsPattern = /^[0-9]+$/u;

const parseDigits = (value: string): Option.Option<ReadonlyArray<number>> => {
  if (!digitsPattern.test(value)) {
    return Option.none();
  }

  const digits: Array<number> = [];

  for (const char of value) {
    digits.push(Number.parseInt(char, 10));
  }

  return Option.some(digits);
};

const modulo10CheckDigit = (digits: ReadonlyArray<number>): string => {
  let sum = 0;

  for (let index = 0; index < digits.length; index += 1) {
    const digit = digits[index] ?? 0;
    const distance = digits.length - 1 - index;
    const weight = distance % 2 === 0 ? 3 : 1;

    sum += digit * weight;
  }

  return String((10 - (sum % 10)) % 10);
};

export const computeGtinCheckDigit = (payload: string): string =>
  Option.match(parseDigits(payload), {
    onNone: () => "",
    onSome: modulo10CheckDigit,
  });

export const verifyGtinCheckDigit = (gtin: string): boolean => {
  if (!digitsPattern.test(gtin) || gtin.length < 2) {
    return false;
  }

  const payload = Str.slice(gtin, 0, -1);
  const actual = Str.slice(gtin, -1);
  const expected = computeGtinCheckDigit(payload);

  return expected.length > 0 && expected === actual;
};

export const ensureGtinCheckDigit = (prefix: string): string => {
  const checkDigit = computeGtinCheckDigit(prefix);

  if (checkDigit.length === 0) {
    return "";
  }

  return `${prefix}${checkDigit}`;
};
