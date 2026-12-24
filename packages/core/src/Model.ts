import * as Currency from "@recipt/money/Currency";
import * as Money from "@recipt/money/Money";
import * as Quantity from "@recipt/units/Quantity";
import * as Schema from "effect/Schema";

export class Modifier extends Schema.Class<Modifier, { readonly brand: unique symbol }>("Modifier")(
  {
    id: Schema.String,
    name: Schema.String,
    unitPrice: Money.Schema,
    quantity: Quantity.Schema,
  },
) {}

export class LineItem extends Schema.Class<LineItem, { readonly brand: unique symbol }>("LineItem")(
  {
    id: Schema.String,
    sku: Schema.optionalKey(Schema.String),
    name: Schema.String,
    quantity: Quantity.Schema,
    unitPrice: Money.Schema,
    modifiers: Schema.Array(Modifier),
    taxCategory: Schema.optionalKey(Schema.String),
  },
) {}

export class Adjustment extends Schema.Class<Adjustment, { readonly brand: unique symbol }>(
  "Adjustment",
)({
  id: Schema.String,
  label: Schema.String,
  amount: Money.Schema,
  lineId: Schema.optionalKey(Schema.String),
}) {}

export class TaxLine extends Schema.Class<TaxLine, { readonly brand: unique symbol }>("TaxLine")({
  id: Schema.String,
  name: Schema.String,
  rate: Schema.Finite,
  base: Money.Schema,
  amount: Money.Schema,
  included: Schema.Boolean,
}) {}

export class FeeLine extends Schema.Class<FeeLine, { readonly brand: unique symbol }>("FeeLine")({
  id: Schema.String,
  name: Schema.String,
  amount: Money.Schema,
  isTaxable: Schema.Boolean,
  isDiscountable: Schema.Boolean,
}) {}

export class TipLine extends Schema.Class<TipLine, { readonly brand: unique symbol }>("TipLine")({
  id: Schema.String,
  amount: Money.Schema,
}) {}

export class RoundingLine extends Schema.Class<RoundingLine, { readonly brand: unique symbol }>(
  "RoundingLine",
)({
  id: Schema.String,
  amount: Money.Schema,
}) {}

export class PricingState extends Schema.Class<PricingState, { readonly brand: unique symbol }>(
  "PricingState",
)({
  currency: Currency.Schema,
  lines: Schema.Array(LineItem),
  adjustments: Schema.Array(Adjustment),
  taxLines: Schema.Array(TaxLine),
  fees: Schema.Array(FeeLine),
  tips: Schema.Array(TipLine),
  rounding: Schema.Array(RoundingLine),
}) {}

export class Totals extends Schema.Class<Totals, { readonly brand: unique symbol }>("Totals")({
  gross: Money.Schema,
  discounts: Money.Schema,
  fees: Money.Schema,
  tax: Money.Schema,
  rounding: Money.Schema,
  tip: Money.Schema,
  grandTotal: Money.Schema,
}) {}

export class ReceiptSnapshot extends Schema.Class<
  ReceiptSnapshot,
  { readonly brand: unique symbol }
>("ReceiptSnapshot")({
  currency: Currency.Schema,
  lines: Schema.Array(LineItem),
  adjustments: Schema.Array(Adjustment),
  taxLines: Schema.Array(TaxLine),
  fees: Schema.Array(FeeLine),
  tips: Schema.Array(TipLine),
  rounding: Schema.Array(RoundingLine),
  totals: Totals,
}) {}
