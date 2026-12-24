import * as Str from "effect/String";
import type * as Money from "./Money.ts";

export type FormatOptions = Omit<Intl.NumberFormatOptions, "style" | "currency">;

const decimalLiteral = (money: Money.Money<string>, maximumFractionDigits: number): string => {
  const fractionDigits = maximumFractionDigits + 2;
  const base = money.currency.base;
  const denominator = base ** BigInt(money.scale);
  const negative = money.amount < 0n;
  const magnitude = negative ? -money.amount : money.amount;
  const scaled = (magnitude * 10n ** BigInt(fractionDigits)) / denominator;
  const digits = Str.padStart(scaled.toString(), fractionDigits + 1, "0");
  const whole = Str.slice(digits, 0, digits.length - fractionDigits);
  const fraction = `.${Str.slice(digits, digits.length - fractionDigits)}`;
  const sign = negative ? "-" : "";

  return `${sign}${whole}${fraction}`;
};

const isNumericLiteral = (value: string): value is Intl.StringNumericLiteral =>
  /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(value);

export const format = (
  money: Money.Money<string>,
  locale: Intl.LocalesArgument,
  options?: FormatOptions,
): string => {
  const requestedMinimum = options?.minimumFractionDigits;
  const requestedMaximum = options?.maximumFractionDigits;

  const effectiveMaximum =
    requestedMaximum ??
    Math.max(money.currency.exponent, money.scale, requestedMinimum ?? money.currency.exponent);

  const minimumFractionDigits = Math.min(
    requestedMinimum ?? money.currency.exponent,
    effectiveMaximum,
  );

  const maximumFractionDigits = Math.max(effectiveMaximum, minimumFractionDigits);
  const literal = decimalLiteral(money, maximumFractionDigits);

  if (!isNumericLiteral(literal)) {
    throw new Error("Money decimal literal is not a valid numeric value");
  }

  const formatter = new Intl.NumberFormat(locale, {
    ...options,
    style: "currency",
    currency: money.currency.code,
    minimumFractionDigits,
    maximumFractionDigits,
  });

  return formatter.format(literal);
};
