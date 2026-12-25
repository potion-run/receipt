import * as Schema from "effect/Schema";

export class PrinterEncodeError extends Schema.TaggedError<
  PrinterEncodeError,
  { readonly brand: unique symbol }
>()("PrinterEncodeError", {
  protocol: Schema.Literals(["escpos", "starprnt", "text", "svg"]),
  reason: Schema.String,
}) {}

export class PrinterTransportError extends Schema.TaggedError<
  PrinterTransportError,
  { readonly brand: unique symbol }
>()("PrinterTransportError", {
  transport: Schema.String,
  reason: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export type PrinterError = PrinterEncodeError | PrinterTransportError;
