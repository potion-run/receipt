# @recipt/presets

Reference pricing pipelines built solely from `@recipt/core`. Each preset bundles a domain-appropriate rule order, receipt snapshotting, settlement, exchange, receipt rendering, and shift reporting behind one options object.

| Subpath                             | Pipeline order                                                                                                                                                          | Domain options                                                                                                                                                                                                                   |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@recipt/presets/Ecommerce`         | Price list -> discounts -> shipments -> promotions (`PromoSolver`) -> free shipping -> fees -> tax                                                                      | `taxTable` (required), `priceList`, `priceContext`, `priceStrategy`, `discounts`, `fees`, `promotions`, `shipments`, `shippingCalculator`/`shipmentCalculator`, `shippingOptions`, `freeShippingThreshold`, `freeShippingMode`, `fx`, `rounding`, `tender`/`tenders` |
| `@recipt/presets/RetailPos`         | Price list -> discounts -> shipments -> free shipping -> fees -> tax                                                                                                    | `taxTable` (required), `priceList`, `priceContext`, `priceStrategy`, `discounts`, `fees`, `shipments`, `shippingCalculator`/`shipmentCalculator`, `shippingOptions`, `freeShippingThreshold`, `freeShippingMode`, `fx`, `rounding`, `tender`/`tenders`                 |
| `@recipt/presets/RestaurantPos`     | Price list -> discounts -> service charge -> fees -> shipments/free shipping -> tax -> tip                                                                               | `taxTable` (required), `priceList`, `priceContext`, `priceStrategy`, `discounts`, `fees`, `shipments`, `shippingCalculator`/`shipmentCalculator`, `shippingOptions`, `freeShippingThreshold`, `freeShippingMode`, `serviceChargePercent`, `serviceChargeTaxable`, `serviceChargeDiscountable`, `tipPercent`, `tipBase` (`pre-tax` \| `post-tax`), `fx`, `rounding`, `tender`/`tenders` |

Every preset exports the shared lifecycle helpers:

- `snapshot(state, fx?)` — build and balance an immutable `ReceiptSnapshot`.
- `pipeline(options)` / `rule` — assemble the composable `PricingRule`.
- `checkout(state, options)` — run the pipeline and return a `ReceiptSnapshot`.
- `checkoutWithTrace(state, options)` / `checkoutTraced` — return a `TracedReceipt` with rule trace entries and near-miss hints.
- `settle(source, tenders, options?)` — delegate to `@recipt/core/Tender.settle`.
- `checkoutWithSettlement(state, options)` / `checkoutWithTenders` — return `{ receipt, settlement, trace, hints }`.
- `exchange` / `evaluateExchange` — delegate to `@recipt/core/Exchange.evaluateExchange`.
- `renderReceipt` / `renderReceiptText` / `receiptText` — delegate to `@recipt/core/ReceiptText.render`.
- `summarizeShift` / `shiftReport` — delegate to `@recipt/core/ShiftReport.summarize`.

`@recipt/presets/RestaurantPos` additionally exports `distributeTips` / `tipPool`, delegating to `@recipt/core/TipPool.distribute`.

## Example

```ts
import * as Ecommerce from "@recipt/presets/Ecommerce";
import * as Spec from "@recipt/core/Spec";
import * as Tax from "@recipt/core/Tax";

const taxTable = Tax.table(
  [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.0825)])],
  "standard",
);

const options: Ecommerce.EcommerceOptions = {
  taxTable,
  discounts: [
    Spec.DiscountPercentSpec.make({
      id: "welcome",
      label: "Welcome 10%",
      percent: 10,
      allocate: true,
    }),
  ],
};
```

Pass `state` and `options` to `Ecommerce.checkout` or `Ecommerce.checkoutWithTrace`. Error types are domain-specific `Schema.TaggedError` unions re-exported from `@recipt/core` and `@recipt/money` (`EcommerceError`, `RetailPosError`, `RestaurantPosError`).
