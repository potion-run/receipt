import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { GBP } from "../../src/money/currencies/GBP.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Service from "../../src/Service.ts";
import * as Tax from "../../src/Tax.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (currency: Currency, amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, 2));

const makeLine = (
  id: string,
  name: string,
  unitPrice: Money.Money<string>,
  taxCategory?: string,
): Model.LineItem =>
  taxCategory === undefined
    ? Model.LineItem.make({
        id,
        name,
        quantity: Count.each(1),
        unitPrice,
        modifiers: [],
      })
    : Model.LineItem.make({
        id,
        name,
        quantity: Count.each(1),
        unitPrice,
        modifiers: [],
        taxCategory,
      });

const makeAdjustment = (
  id: string,
  label: string,
  amount: Money.Money<string>,
  lineId?: string,
): Model.Adjustment =>
  lineId === undefined
    ? Model.Adjustment.make({ id, label, amount })
    : Model.Adjustment.make({ id, label, amount, lineId });

const makeState = (
  currency: Currency,
  lines: ReadonlyArray<Model.LineItem>,
  adjustments: ReadonlyArray<Model.Adjustment> = [],
): Model.PricingState =>
  Model.PricingState.make({
    currency,
    lines,
    adjustments,
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

describe("US sales tax (exclusive)", () => {
  it.effect("adds exclusive sales tax on top of the taxable base", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Coffee", makeMoney(USD, 10000n), "standard"),
      ]);

      const taxTable = Tax.table(
        [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.0825)])],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);
      const taxLine = result.taxLines[0];

      expect(result.taxLines.length).toBe(1);
      expect(taxLine?.base.amount).toBe(10000n);
      expect(taxLine?.amount.amount).toBe(825n);
      expect(taxLine?.rate).toBe(0.0825);
      expect(taxLine?.included).toBe(false);

      const totals = yield* Ledger.totals(result);

      expect(totals.tax.amount).toBe(825n);
      expect(totals.grandTotal.amount).toBe(10825n);
    }),
  );

  it.effect("computes exclusive tax directly with taxExclusive", () =>
    Effect.gen(function* () {
      const base = makeMoney(USD, 20000n);
      const tax = yield* Tax.taxExclusive(base, 0.0825);

      expect(tax.amount).toBe(1650n);
    }),
  );
});

describe("EU and UK VAT (inclusive)", () => {
  it.effect("extracts UK 20% VAT from a tax-inclusive price", () =>
    Effect.gen(function* () {
      const state = makeState(GBP, [makeLine("line-1", "Tea", makeMoney(GBP, 12000n), "standard")]);

      const taxTable = Tax.table(
        [Tax.category("standard", [Tax.inclusiveRate("vat", "VAT", 0.2)])],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);
      const taxLine = result.taxLines[0];

      expect(taxLine?.base.amount).toBe(10000n);
      expect(taxLine?.amount.amount).toBe(2000n);
      expect(taxLine?.included).toBe(true);

      const totals = yield* Ledger.totals(result);

      expect(totals.tax.amount).toBe(2000n);
      expect(totals.grandTotal.amount).toBe(12000n);
    }),
  );

  it.effect("extracts EU 19% VAT from a tax-inclusive price", () =>
    Effect.gen(function* () {
      const state = makeState(EUR, [
        makeLine("line-1", "Bread", makeMoney(EUR, 11900n), "standard"),
      ]);

      const taxTable = Tax.table(
        [Tax.category("standard", [Tax.inclusiveRate("vat", "VAT", 0.19)])],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);

      expect(result.taxLines[0]?.base.amount).toBe(10000n);
      expect(result.taxLines[0]?.amount.amount).toBe(1900n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(11900n);
    }),
  );

  it.effect("splits inclusive tax into net and tax directly with taxInclusive", () =>
    Effect.gen(function* () {
      const breakdown = yield* Tax.taxInclusive(makeMoney(GBP, 12000n), 0.2);

      expect(breakdown.net.amount).toBe(10000n);
      expect(breakdown.tax.amount).toBe(2000n);
    }),
  );
});

describe("tax-inclusive discounts", () => {
  it.effect("backs out VAT from a discounted tax-inclusive line", () =>
    Effect.gen(function* () {
      const state = makeState(
        GBP,
        [makeLine("line-1", "Coat", makeMoney(GBP, 12000n), "standard")],
        [makeAdjustment("adj-1", "Promotion", makeMoney(GBP, 1200n), "line-1")],
      );

      const taxTable = Tax.table(
        [Tax.category("standard", [Tax.inclusiveRate("vat", "VAT", 0.2)])],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);
      const taxLine = result.taxLines[0];

      expect(taxLine?.base.amount).toBe(9000n);
      expect(taxLine?.amount.amount).toBe(1800n);
      expect(taxLine?.included).toBe(true);

      const totals = yield* Ledger.totals(result);

      expect(totals.discounts.amount).toBe(1200n);
      expect(totals.tax.amount).toBe(1800n);
      expect(totals.grandTotal.amount).toBe(10800n);
    }),
  );

  it.effect("allocates an order-level discount before backing out inclusive VAT", () =>
    Effect.gen(function* () {
      const state = makeState(
        GBP,
        [
          makeLine("line-1", "Coat", makeMoney(GBP, 12000n), "standard"),
          makeLine("line-2", "Scarf", makeMoney(GBP, 12000n), "standard"),
        ],
        [makeAdjustment("adj-1", "Order promotion", makeMoney(GBP, 2400n))],
      );

      const taxTable = Tax.table(
        [Tax.category("standard", [Tax.inclusiveRate("vat", "VAT", 0.2)])],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);
      const taxTotal = yield* Ledger.tax(result);
      const grandTotal = yield* Ledger.grandTotal(result);

      expect(result.taxLines.length).toBe(2);
      expect(taxTotal.amount).toBe(3600n);
      expect(grandTotal.amount).toBe(21600n);
    }),
  );
});

describe("per-line tax categories", () => {
  it.effect("applies different inclusive rates per line category", () =>
    Effect.gen(function* () {
      const state = makeState(GBP, [
        makeLine("line-1", "Electronics", makeMoney(GBP, 12000n), "standard"),
        makeLine("line-2", "Energy drink", makeMoney(GBP, 10500n), "reduced"),
        makeLine("line-3", "Book", makeMoney(GBP, 5000n), "zero"),
      ]);

      const taxTable = Tax.table(
        [
          Tax.category("standard", [Tax.inclusiveRate("vat-standard", "VAT", 0.2)]),
          Tax.category("reduced", [Tax.inclusiveRate("vat-reduced", "VAT", 0.05)]),
          Tax.category("zero", []),
        ],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);
      const totals = yield* Ledger.totals(result);

      expect(result.taxLines.length).toBe(2);
      expect(result.taxLines[0]?.id).toBe("line-1:vat-standard");
      expect(result.taxLines[0]?.amount.amount).toBe(2000n);
      expect(result.taxLines[1]?.id).toBe("line-2:vat-reduced");
      expect(result.taxLines[1]?.amount.amount).toBe(500n);
      expect(totals.tax.amount).toBe(2500n);
      expect(totals.grandTotal.amount).toBe(27500n);
    }),
  );

  it.effect("falls back to the default category and applies exclusive category rates", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Gadget", makeMoney(USD, 10000n), "standard"),
        makeLine("line-2", "Snack", makeMoney(USD, 10000n), "reduced"),
        makeLine("line-3", "Unknown", makeMoney(USD, 10000n)),
      ]);

      const taxTable = Tax.table(
        [
          Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)]),
          Tax.category("reduced", [Tax.exclusiveRate("food-tax", "Food tax", 0.05)]),
        ],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);

      expect(result.taxLines.length).toBe(3);
      expect(result.taxLines[0]?.amount.amount).toBe(1000n);
      expect(result.taxLines[1]?.amount.amount).toBe(500n);
      expect(result.taxLines[2]?.amount.amount).toBe(1000n);
      expect((yield* Ledger.tax(result)).amount).toBe(2500n);
    }),
  );
});

describe("compound and cascading taxes", () => {
  it.effect("applies compound tax on the base plus prior taxes", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Service", makeMoney(USD, 10000n), "standard"),
      ]);

      const taxTable = Tax.table(
        [
          Tax.category("standard", [
            Tax.exclusiveRate("gst", "GST", 0.05),
            Tax.exclusiveRate("pst", "PST", 0.07, true),
          ]),
        ],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);

      expect(result.taxLines.length).toBe(2);
      expect(result.taxLines[0]?.base.amount).toBe(10000n);
      expect(result.taxLines[0]?.amount.amount).toBe(500n);
      expect(result.taxLines[1]?.base.amount).toBe(10500n);
      expect(result.taxLines[1]?.amount.amount).toBe(735n);
      expect((yield* Ledger.tax(result)).amount).toBe(1235n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(11235n);
    }),
  );

  it.effect("keeps non-compound taxes on the original base", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Service", makeMoney(USD, 10000n), "standard"),
      ]);

      const taxTable = Tax.table(
        [
          Tax.category("standard", [
            Tax.exclusiveRate("gst", "GST", 0.05),
            Tax.exclusiveRate("pst", "PST", 0.07),
          ]),
        ],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);

      expect(result.taxLines[0]?.base.amount).toBe(10000n);
      expect(result.taxLines[0]?.amount.amount).toBe(500n);
      expect(result.taxLines[1]?.base.amount).toBe(10000n);
      expect(result.taxLines[1]?.amount.amount).toBe(700n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(11200n);
    }),
  );

  it.effect("cascades three compound tax tiers", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Service", makeMoney(USD, 10000n), "standard"),
      ]);

      const taxTable = Tax.table(
        [
          Tax.category("standard", [
            Tax.exclusiveRate("tier-a", "Tier A", 0.1),
            Tax.exclusiveRate("tier-b", "Tier B", 0.05, true),
            Tax.exclusiveRate("tier-c", "Tier C", 0.02, true),
          ]),
        ],
        "standard",
      );

      const result = yield* Pipeline.evaluate(Tax.rule(taxTable), state);

      expect(result.taxLines[0]?.amount.amount).toBe(1000n);
      expect(result.taxLines[1]?.base.amount).toBe(11000n);
      expect(result.taxLines[1]?.amount.amount).toBe(550n);
      expect(result.taxLines[2]?.base.amount).toBe(11550n);
      expect(result.taxLines[2]?.amount.amount).toBe(231n);
      expect((yield* Ledger.tax(result)).amount).toBe(1781n);
    }),
  );
});

describe("pluggable services", () => {
  it.effect("resolves per-line tax rates through TaxResolver", () =>
    Effect.gen(function* () {
      const state = makeState(USD, [
        makeLine("line-1", "Book", makeMoney(USD, 20000n), "books"),
        makeLine("line-2", "Gadget", makeMoney(USD, 10000n), "standard"),
      ]);

      const resolver = {
        resolve: (category: Option.Option<string>) => {
          if (Option.isSome(category) && category.value === "books") {
            return Effect.succeed([Tax.exclusiveRate("tax-exempt", "Tax-exempt", 0)]);
          }

          return Effect.succeed([Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)]);
        },
      };

      const result = yield* Pipeline.evaluate(Tax.fromResolver, state).pipe(
        Effect.provideService(Service.TaxResolver, resolver),
      );

      expect(result.taxLines.length).toBe(1);
      expect(result.taxLines[0]?.id).toBe("line-2:sales-tax");
      expect(result.taxLines[0]?.amount.amount).toBe(1000n);
    }),
  );

  it.effect("uses AllocationRemainderPolicy when splitting order discounts before tax", () =>
    Effect.gen(function* () {
      const state = makeState(
        USD,
        [
          makeLine("line-1", "Standard", makeMoney(USD, 1000n), "standard"),
          makeLine("line-2", "Reduced one", makeMoney(USD, 1000n), "reduced"),
          makeLine("line-3", "Reduced two", makeMoney(USD, 1000n), "reduced"),
        ],
        [makeAdjustment("adj-1", "Coupon", makeMoney(USD, 100n))],
      );

      const taxTable = Tax.table(
        [
          Tax.category("standard", [Tax.exclusiveRate("zero", "Zero", 0)]),
          Tax.category("reduced", [Tax.exclusiveRate("full", "Full", 1)]),
        ],
        "standard",
      );

      const program = Pipeline.evaluate(Tax.rule(taxTable), state);
      const defaultResult = yield* program;

      const overriddenResult = yield* program.pipe(
        Effect.provideService(Service.AllocationRemainderPolicy, "last"),
      );

      expect((yield* Ledger.tax(defaultResult)).amount).toBe(1934n);
      expect((yield* Ledger.tax(overriddenResult)).amount).toBe(1933n);
    }),
  );

  it.effect("provides PriceBook and FxProvider through Context.Service", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const priceBook = yield* Service.PriceBook;
        const fxProvider = yield* Service.FxProvider;
        const price = yield* priceBook.lookup("SKU-1");
        const rate = yield* fxProvider.rate(USD, EUR);

        return { price, rate };
      });

      const result = yield* program.pipe(
        Effect.provideService(Service.PriceBook, {
          lookup: (sku: string) =>
            sku === "SKU-1" ? Effect.succeedSome(makeMoney(USD, 500n)) : Effect.succeedNone,
        }),
        Effect.provideService(Service.FxProvider, {
          rate: () => Effect.succeedNone,
        }),
      );

      expect(Option.isSome(result.price)).toBe(true);
      expect(Option.isNone(result.rate)).toBe(true);
    }),
  );
});

describe("context-aware tax resolvers", () => {
  it.effect("passes line and base context to TaxResolver for lines and taxable fees", () =>
    Effect.gen(function* () {
      const asOf = DateTime.makeUnsafe("2025-06-01T00:00:00.000Z");
      const fallbackAsOf = DateTime.makeUnsafe("2024-01-01T00:00:00.000Z");

      const state = Model.PricingState.make({
        currency: USD,
        lines: [
          Model.LineItem.make({
            id: "line-1",
            sku: "SKU-1",
            name: "Tea",
            quantity: Count.each(1),
            unitPrice: makeMoney(USD, 10000n),
            modifiers: [],
            taxCategory: "standard",
          }),
          Model.LineItem.make({
            id: "line-2",
            name: "Mystery",
            quantity: Count.each(1),
            unitPrice: makeMoney(USD, 5000n),
            modifiers: [],
          }),
        ],
        adjustments: [],
        taxLines: [],
        fees: [
          Model.FeeLine.make({
            id: "fee-1",
            name: "Gift wrap",
            amount: makeMoney(USD, 500n),
            isTaxable: true,
            isDiscountable: false,
          }),
        ],
        tips: [],
        rounding: [],
      });

      const seen: Array<{
        readonly category: Option.Option<string>;
        readonly context: Option.Option<Service.TaxContext>;
      }> = [];

      const resolver = {
        resolve: (category: Option.Option<string>, context?: Service.TaxContext) => {
          seen.push({ category, context: Option.fromUndefinedOr(context) });

          if (context?.line?.sku === "SKU-1") {
            return Effect.succeed([Tax.exclusiveRate("premium", "Premium tax", 0.1)]);
          }

          if (context?.line !== undefined) {
            return Effect.succeed([Tax.exclusiveRate("standard", "Standard tax", 0.05)]);
          }

          return Effect.succeed([Tax.exclusiveRate("fee-tax", "Fee tax", 0.02)]);
        },
      };

      const result = yield* Pipeline.evaluate(
        Tax.fromResolverWith({
          asOf: fallbackAsOf,
          context: {
            jurisdiction: "IN",
            region: "IN-KA",
            customerTaxId: "GSTIN-1",
            metadata: { channel: "store" },
            asOf,
          },
        }),
        state,
      ).pipe(Effect.provideService(Service.TaxResolver, resolver));

      expect(result.taxLines.length).toBe(3);
      expect(result.taxLines[0]?.id).toBe("line-1:premium");
      expect(result.taxLines[0]?.amount.amount).toBe(1000n);
      expect(result.taxLines[1]?.id).toBe("line-2:standard");
      expect(result.taxLines[1]?.amount.amount).toBe(250n);
      expect(result.taxLines[2]?.id).toBe("fee-1:fee-tax");
      expect(result.taxLines[2]?.amount.amount).toBe(10n);
      expect((yield* Ledger.tax(result)).amount).toBe(1260n);

      const first = seen[0];
      const firstContext = Option.getOrUndefined(first?.context ?? Option.none());

      expect(Option.getOrUndefined(first?.category ?? Option.none())).toBe("standard");
      expect(firstContext?.line?.id).toBe("line-1");
      expect(firstContext?.line?.sku).toBe("SKU-1");
      expect(firstContext?.line?.name).toBe("Tea");
      expect(firstContext?.line?.taxCategory).toBe("standard");
      expect(firstContext?.region).toBe("IN-KA");
      expect(firstContext?.jurisdiction).toBe("IN");
      expect(firstContext?.customerTaxId).toBe("GSTIN-1");
      expect(firstContext?.metadata?.channel).toBe("store");
      expect(firstContext?.asOf).toBe(asOf);

      const second = seen[1];
      const secondContext = Option.getOrUndefined(second?.context ?? Option.none());

      expect(Option.isNone(second?.category ?? Option.none())).toBe(true);
      expect(secondContext?.line?.id).toBe("line-2");
      expect(secondContext?.line?.name).toBe("Mystery");
      expect(secondContext?.line?.sku).toBeUndefined();
      expect(secondContext?.line?.taxCategory).toBeUndefined();
      expect(secondContext?.asOf).toBe(asOf);

      const feeCall = seen[2];
      const feeContext = Option.getOrUndefined(feeCall?.context ?? Option.none());

      expect(Option.isNone(feeCall?.category ?? Option.none())).toBe(true);
      expect(feeContext?.line).toBeUndefined();
      expect(feeContext?.region).toBe("IN-KA");
      expect(feeContext?.asOf).toBe(asOf);
    }),
  );

  it.effect("coalesces context.asOf with options.asOf and forwards tax options", () =>
    Effect.gen(function* () {
      const resolver = {
        resolve: () => Effect.succeed([Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)]),
      };

      const state = makeState(USD, [
        makeLine("line-1", "Gadget", makeMoney(USD, 10000n), "standard"),
      ]);

      const exemption = Tax.orderExemption({
        certificateId: "resale-1",
        reason: "resale",
        orderId: "order-1",
        expiresAt: DateTime.makeUnsafe("2024-06-01T00:00:00.000Z"),
      });

      const validAsOf = DateTime.makeUnsafe("2024-01-01T00:00:00.000Z");
      const expiredAsOf = DateTime.makeUnsafe("2024-07-01T00:00:00.000Z");

      const exempted = yield* Pipeline.evaluate(
        Tax.fromResolverWith({ exemption, asOf: validAsOf }),
        state,
      ).pipe(Effect.provideService(Service.TaxResolver, resolver));

      const expired = yield* Pipeline.evaluate(
        Tax.fromResolverWith({ exemption, asOf: expiredAsOf }),
        state,
      ).pipe(Effect.provideService(Service.TaxResolver, resolver));

      const locked = yield* Pipeline.evaluate(
        Tax.fromResolverWith({ shelfPriceLocked: true }),
        state,
      ).pipe(Effect.provideService(Service.TaxResolver, resolver));

      expect(exempted.taxLines.length).toBe(0);
      expect(exempted.taxAudit?.[0]?.kind).toBe("exemption");
      expect(expired.taxLines.length).toBe(1);
      expect(locked.taxLines.length).toBe(1);
      expect(locked.taxLines[0]?.included).toBe(true);
    }),
  );
});
