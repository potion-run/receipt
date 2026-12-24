import type { CurrencyMismatchError, InvalidScaleError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Schema from "effect/Schema";

export const UnbalancedComponentSchema = Schema.Literals([
  "gross",
  "discounts",
  "fees",
  "tax",
  "rounding",
  "tip",
  "grandTotal",
]);

export type UnbalancedComponent = typeof UnbalancedComponentSchema.Type;

export class UnbalancedLedgerError extends Schema.TaggedError<
  UnbalancedLedgerError,
  { readonly brand: unique symbol }
>()("UnbalancedLedgerError", {
  component: UnbalancedComponentSchema,
  expected: Money.Schema,
  actual: Money.Schema,
}) {}

export class InvalidPricingStateError extends Schema.TaggedError<
  InvalidPricingStateError,
  { readonly brand: unique symbol }
>()("InvalidPricingStateError", {
  field: Schema.String,
  reason: Schema.String,
}) {}

export type PricingError =
  | UnbalancedLedgerError
  | InvalidPricingStateError
  | CurrencyMismatchError
  | InvalidScaleError;
