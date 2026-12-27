import * as Schema from "effect/Schema";

export class CurrencyMismatchError extends Schema.TaggedError<
  CurrencyMismatchError,
  { readonly brand: unique symbol }
>()("CurrencyMismatchError", {
  expected: Schema.String,
  actual: Schema.String,
}) {}

export class InvalidScaleError extends Schema.TaggedError<
  InvalidScaleError,
  { readonly brand: unique symbol }
>()("InvalidScaleError", {
  scale: Schema.Finite,
}) {}

export class InvalidRatiosError extends Schema.TaggedError<
  InvalidRatiosError,
  { readonly brand: unique symbol }
>()("InvalidRatiosError", {
  ratios: Schema.Array(Schema.Finite),
}) {}

export class DivisionByZeroError extends Schema.TaggedError<
  DivisionByZeroError,
  { readonly brand: unique symbol }
>()("DivisionByZeroError", {
  dividend: Schema.BigInt,
}) {}

export class InvalidAmountError extends Schema.TaggedError<
  InvalidAmountError,
  { readonly brand: unique symbol }
>()("InvalidAmountError", {
  amount: Schema.String,
}) {}

export class UnknownCurrencyError extends Schema.TaggedError<
  UnknownCurrencyError,
  { readonly brand: unique symbol }
>()("UnknownCurrencyError", {
  code: Schema.String,
}) {}
