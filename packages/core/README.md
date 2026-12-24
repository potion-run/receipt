# @recipt/core

Pure, storage-agnostic pricing models, equations, and POS/commerce primitives built on `@recipt/money`, `@recipt/units`, and Effect v4. A `PricingRule` is an immutable transformation:

```ts
type PricingRule<_Ctx = Model.PricingState, E = never, R = never> = (
  state: Model.PricingState,
) => Effect.Effect<Model.PricingState, E, R>;
```

Rules compose with `Rule.sequence` and related combinators, while `Pipeline.evaluate` runs them. Domain models and serializable rule specs are `Schema` classes/unions. External lookups plug in through `Context.Service` (`PriceBook`, `TaxResolver`, `FxProvider`) and defaults through `Context.Reference` (`AllocationRemainderPolicy`, `@recipt/money/Rounding.RoundingPolicy`). `Ledger.assertBalanced` verifies receipt conservation.

## Modules

| Subpath                       | Exports / responsibilities                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@recipt/core/Model`          | `Modifier`, `LineItem`, `Adjustment`, `TaxLine`, `TaxExemption`, `TaxAuditRecord`, `FeeLine`, `TipLine`, `RoundingLine`, `PricingState`, `Totals`, `ReceiptSnapshot`                                                                                                                                                                                                                                  |
| `@recipt/core/Error`          | `PricingError`, `UnbalancedLedgerError`, `InvalidPricingStateError`                                                                                                                                                                                                                                                                                                                                    |
| `@recipt/core/Ledger`         | `modifierAmount`, `lineGross`, `gross`, `discounts`, `fees`, `tax`, `rounding`, `tip`, `totals`, `grandTotal`, `assertBalanced`                                                                                                                                                                                                                                                                       |
| `@recipt/core/Rule`           | `PricingRule`, `StatePredicate`, `EligibilityCheck`, `identity`, `sequence`, `when`, `whenEligible`, `forLines`, `bestOf`, `exclusive`, `cap`, `allocate`, `fromSpec`, `hasTag`, `inSeat`, `inCourse`                                                                                                                                                                                                 |
| `@recipt/core/Pipeline`       | `evaluate`, `evaluatePure`                                                                                                                                                                                                                                                                                                                                                                             |
| `@recipt/core/Spec`           | Serializable `ConditionSpec`, `DiscountSpec`, `FeeSpec`, `RuleSpec`; `toRational`, `toRate`, `parseAmount`, `conditionMatches`, `DecimalString`, `PercentSchema`, `NonNegativeSchema`, `PositiveIntSchema`, `VolumeTier`                                                                                                                                                                               |
| `@recipt/core/Discount`       | `orderPercent`/`percent`, `linePercent`, `fixed`/`orderFixed`, `lineFixed`, `fixedPrice`, `buyXGetY`, `tieredVolume`, `proRata`/`allocate`                                                                                                                                                                                                                                                              |
| `@recipt/core/Fee`            | `fixed`, `percent`, `serviceCharge`, `serviceChargeFixed`                                                                                                                                                                                                                                                                                                                                              |
| `@recipt/core/Tax`            | `TaxRate`, `TaxCategory`, `TaxTable`, `exclusiveRate`, `inclusiveRate`, `category`, `table`, `ratesFor`, `taxExclusive`, `taxInclusive`, `shelfPriceInclusive`/`shelfPriceLocked`/`shelfPrice`, `exemption`/`customerExemption`/`orderExemption`/`reverseChargeExemption`, `exempt`, `reverseCharge`, `rule`, `flatRule`, `fromResolver`                                                                 |
| `@recipt/core/Tip`            | `preTaxBase`, `postTaxBase`, `suggestPreTax`, `suggestPostTax`, `fixed`, `percent`, `preTaxPercent`, `postTaxPercent`                                                                                                                                                                                                                                                                                    |
| `@recipt/core/Service`        | `TaxRate`, `PriceBook`, `TaxResolver`, `FxProvider`, `AllocationRemainderPolicy`                                                                                                                                                                                                                                                                                                                       |
| `@recipt/core/PriceList`      | `PriceList`, `PriceEntry`, `PriceWindow`, `PriceContext`, `PriceStrategy` (`lowest` \| `priority`), `eligibleEntries`, `resolveEntry`, `resolveAtClock`, `resolvePrice`, `rule`                                                                                                                                                                                                                         |
| `@recipt/core/Bundle`         | `BundleItem`, `BundleComponent`, `expandBundle`                                                                                                                                                                                                                                                                                                                                                        |
| `@recipt/core/Deposit`        | `DepositSpec`, `DepositKind` (`bottle` \| `container` \| `eco`), `apply`, `refund`                                                                                                                                                                                                                                                                                                                     |
| `@recipt/core/Shipment`       | `Shipment`, `ShipmentDimensions`, `WeightRate`, `VolumetricRate`, `FulfillmentType` (`ship` \| `pickup` \| `digital`), `ThresholdMode`, `dimensionalWeight`/`volumetricWeight`, `weightCalculator`/`weightRate`, `volumetricWeightCalculator`/`volumetricWeightRate`, `summarize`, `plan`, `apply`, `rule`, `freeShipping`, `shippingDiscount`/`shippingDiscountPercent`, `shippingDiscountFixed` |
| `@recipt/core/PromoSolver`     | `PromotionClass`, `CombinesWith`, `PromotionCandidate`, `PromoSolverOptions`, `PromoSolveResult`, `canCombine`, `solve`, `rule` — optimal compatible subset solving with priority, exclusive groups, budgets, and trace output                                                                                                                                                                          |
| `@recipt/core/Split`          | `LineShare`, `SplitGroup`, `CheckSplit`, `share`, `group`, `groupWithShares`, `sum`, `even`, `custom`, `byItem`/`bySeat`                                                                                                                                                                                                                                                                              |
| `@recipt/core/Refund`         | `Refund`, `RefundLine`, `full`, `lines`, `line`, `partial`/`ofAmount`                                                                                                                                                                                                                                                                                                                                  |
| `@recipt/core/Exchange`       | `ExchangeResult`, `RestockingFee`, `fixed`, `percent`, `evaluateExchange` — return/replacement net balance, taxable restocking fees, optional store credit                                                                                                                                                                                                                                            |
| `@recipt/core/CashRounding`   | `TenderRounding`, `CashRoundingResult`, `round`, `adjustment`, `rule`, `resolve`, `apply`, `roundForTender`, `applyForTender`/`applyTender`                                                                                                                                                                                                                                                            |
| `@recipt/core/Tender`         | `Cash`, `Card`, `GiftCard`, `StoreCredit`, `LoyaltyPoints`, `Tender`, `Settlement`, `settle`/`compute`                                                                                                                                                                                                                                                                                                |
| `@recipt/core/Loyalty`        | `LoyaltyRate`, `point`/`points`, `earn`, `redeem`, `clawback`/`refundClawback`, `applyClawback`                                                                                                                                                                                                                                                                                                        |
| `@recipt/core/Trace`          | `Applied`, `Skipped`, `LostCompetition`, `TraceEntry`, `Eligible`, `Ineligible`, `EligibilityResult`, `TraceSink`, `recordTrace`, `upsellHint`, `upsellHints`, `TracedReceipt`, `evaluateWithTrace`                                                                                                                                                                                                    |
| `@recipt/core/TipPool`        | `PoolParticipant`, `TipPayout`, `distribute`                                                                                                                                                                                                                                                                                                                                                           |
| `@recipt/core/Diff`           | `ReceiptDiff`, `LineChange`, `AdjustmentChange`, `TaxLineChange`, `FeeChange`, `diff`                                                                                                                                                                                                                                                                                                                  |
| `@recipt/core/Accounting`     | `AccountMap`, `defaultAccounts`, `JournalEntry`, `AccountingOptions`, `toJournalEntries`                                                                                                                                                                                                                                                                                                               |
| `@recipt/core/ShiftReport`    | `ShiftInput`, `ShiftSummary`, `TaxTotal`, `TenderTotal`, `TenderKind`, `OpeningFloat`, `PayIn`, `PayOut`, `CashDrop`, `DrawerEvent`, `summarize`                                                                                                                                                                                                                                                      |
| `@recipt/core/ReceiptText`    | `RenderOptions`, `defaultRenderOptions`, `render` — fixed-width plain-text receipt rendering with optional settlement                                                                                                                                                                                                                                                                                  |
| `@recipt/core/Marketplace`    | `VendorSplitRule`, `ProcessorFeeSpec`, `LineVendorMap`, `VendorPayout`, `MarketplaceBreakdown`, `splitReceipt`                                                                                                                                                                                                                                                                                         |
| `@recipt/core/Subscription`   | `ProrationInput`, `ProrationOptions`, `ProrationResult`, `CreditNote`, `prorate`/`evaluateProration`, `UsageTier`, `UsageTierModel` (`graduated` \| `volume` \| `stairstep`), `evaluateUsageTiers`                                                                                                                                                                                                     |

The root barrel `@recipt/core` re-exports every module as a namespace; granular subpaths are recommended for tree-shaking.

## Example

```ts
import * as Discount from "@recipt/core/Discount";
import * as Ledger from "@recipt/core/Ledger";
import * as Model from "@recipt/core/Model";
import * as Pipeline from "@recipt/core/Pipeline";
import * as Rule from "@recipt/core/Rule";
import * as Tax from "@recipt/core/Tax";
import * as Count from "@recipt/units/Count";
import * as Money from "@recipt/money/Money";
import { USD } from "@recipt/money/currencies/USD";
import * as Effect from "effect/Effect";

const program = Effect.gen(function* () {
  const unitPrice = yield* Money.fromMinorUnits(USD, 2000n);
  const state = Model.PricingState.make({
    currency: USD,
    lines: [
      Model.LineItem.make({
        id: "line-1",
        name: "Coffee beans",
        quantity: Count.each(2),
        unitPrice,
        modifiers: [],
        taxCategory: "standard",
      }),
    ],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

  const taxTable = Tax.table(
    [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.08)])],
    "standard",
  );

  const rule = Rule.sequence(
    Discount.orderPercent(10, "10% off", "promo"),
    Tax.rule(taxTable),
  );
  const evaluated = yield* Pipeline.evaluate(rule, state);

  return yield* Ledger.totals(evaluated);
});
```
