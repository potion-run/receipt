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

export type BarcodeError = InvalidBarcodeDataError | InvalidCheckDigitError | QrCapacityError;
