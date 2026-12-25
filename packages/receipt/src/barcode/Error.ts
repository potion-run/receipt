import * as Schema from "effect/Schema";

export class InvalidBarcodeDataError extends Schema.TaggedError<
  InvalidBarcodeDataError,
  { readonly brand: unique symbol }
>()("InvalidBarcodeDataError", {
  symbology: Schema.String,
  reason: Schema.String,
}) {}

export class InvalidCheckDigitError extends Schema.TaggedError<
  InvalidCheckDigitError,
  { readonly brand: unique symbol }
>()("InvalidCheckDigitError", {
  symbology: Schema.String,
  expected: Schema.String,
  actual: Schema.String,
}) {}

export class QrCapacityError extends Schema.TaggedError<
  QrCapacityError,
  { readonly brand: unique symbol }
>()("QrCapacityError", {
  reason: Schema.String,
}) {}

export class InvalidGs1DataError extends Schema.TaggedError<
  InvalidGs1DataError,
  { readonly brand: unique symbol }
>()("InvalidGs1DataError", {
  reason: Schema.String,
  ai: Schema.optionalKey(Schema.String),
  position: Schema.optionalKey(Schema.Int),
}) {}

export type BarcodeError =
  | InvalidBarcodeDataError
  | InvalidCheckDigitError
  | QrCapacityError
  | InvalidGs1DataError;
