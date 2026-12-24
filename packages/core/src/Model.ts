// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - FxSnapshot carries exact effect/Rational rates pinned by the workspace catalog
import * as Currency from "@recipt/money/Currency";
import * as Money from "@recipt/money/Money";
import * as Quantity from "@recipt/units/Quantity";
import * as Schema from "effect/Schema";
import * as Fx from "./Fx.ts";

export class Modifier extends Schema.Class<Modifier, { readonly brand: unique symbol }>("Modifier")(
  {
    id: Schema.String,
    name: Schema.String,
    unitPrice: Money.Schema,
    quantity: Quantity.Schema,
  },
) {}

const LineTags = Schema.Array(Schema.String);

export class LineItem extends Schema.Class<LineItem, { readonly brand: unique symbol }>("LineItem")(
  {
    id: Schema.String,
    sku: Schema.optionalKey(Schema.String),
    name: Schema.String,
    quantity: Quantity.Schema,
    unitPrice: Money.Schema,
    modifiers: Schema.Array(Modifier),
    taxCategory: Schema.optionalKey(Schema.String),
    tags: Schema.optionalKey(LineTags),
    seat: Schema.optionalKey(Schema.String),
    course: Schema.optionalKey(Schema.String),
    isDiscountable: Schema.optionalKey(Schema.Boolean),
    isTaxExempt: Schema.optionalKey(Schema.Boolean),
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

export const TaxExemptionScope = Schema.Literals(["customer", "order"]);

export type TaxExemptionScope = typeof TaxExemptionScope.Type;

export const ReverseChargeRegime = Schema.Literals(["eu", "uk"]);

export type ReverseChargeRegime = typeof ReverseChargeRegime.Type;

export class TaxExemption extends Schema.Class<TaxExemption, { readonly brand: unique symbol }>(
  "TaxExemption",
)({
  certificateId: Schema.String,
  reason: Schema.String,
  scope: Schema.optional(TaxExemptionScope),
  customerId: Schema.optional(Schema.String),
  orderId: Schema.optional(Schema.String),
  jurisdiction: Schema.optional(Schema.String),
  customerVatId: Schema.optional(Schema.String),
  supplierVatId: Schema.optional(Schema.String),
  reverseCharge: Schema.optional(Schema.Boolean),
  regime: Schema.optional(ReverseChargeRegime),
  certificateType: Schema.optional(Schema.String),
  issuedAt: Schema.optional(Schema.DateTimeUtc),
  expiresAt: Schema.optional(Schema.DateTimeUtc),
}) {}

export const TaxAuditKind = Schema.Literals(["exemption", "reverse-charge"]);

export type TaxAuditKind = typeof TaxAuditKind.Type;

export class TaxAuditRecord extends Schema.Class<TaxAuditRecord, { readonly brand: unique symbol }>(
  "TaxAuditRecord",
)({
  id: Schema.String,
  kind: TaxAuditKind,
  reason: Schema.String,
  rate: Schema.Finite,
  base: Money.Schema,
  amount: Money.Schema,
  lineId: Schema.optional(Schema.String),
  certificateId: Schema.optional(Schema.String),
  scope: Schema.optional(TaxExemptionScope),
  customerId: Schema.optional(Schema.String),
  orderId: Schema.optional(Schema.String),
  jurisdiction: Schema.optional(Schema.String),
  regime: Schema.optional(ReverseChargeRegime),
  customerVatId: Schema.optional(Schema.String),
  supplierVatId: Schema.optional(Schema.String),
}) {
  get type(): TaxAuditKind {
    return this.kind;
  }
}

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
  taxExemption: Schema.optional(TaxExemption),
  taxAudit: Schema.Array(TaxAuditRecord).pipe(Schema.optional),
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
  taxExemption: Schema.optional(TaxExemption),
  taxAudit: Schema.Array(TaxAuditRecord).pipe(Schema.optional),
  fx: Schema.optional(Fx.FxSnapshot),
}) {}
