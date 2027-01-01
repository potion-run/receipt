import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";
import * as Fx from "../../src/Fx.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary and effect/Rational are the pinned property-testing APIs
import * as Convert from "../../src/money/Convert.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { GBP } from "../../src/money/currencies/GBP.ts";
import { JPY } from "../../src/money/currencies/JPY.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Rule from "../../src/Rule.ts";
import * as Tax from "../../src/Tax.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (currency: Currency, amount: bigint, scale = 2): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, scale));

const makeLine = (
  id: string,
  unitPrice: Money.Money<string>,
  taxCategory = "standard",
): Model.LineItem =>
  Model.LineItem.make({
    id,
    name: id,
    quantity: Count.each(1),
    unitPrice,
    modifiers: [],
    taxCategory,
  });

const makeState = (
  currency: Currency,
  lines: ReadonlyArray<Model.LineItem>,
  exemption?: Model.TaxExemption,
): Model.PricingState =>
  Model.PricingState.make({
    currency,
    lines,
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
    taxExemption: exemption,
  });

const vatTable = (rate: number): Tax.TaxTable =>
  Tax.table([Tax.category("standard", [Tax.inclusiveRate("vat", "VAT", rate)])], "standard");

const exclusiveTable = (rate: number): Tax.TaxTable =>
  Tax.table(
    [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", rate)])],
    "standard",
  );

const roundTrip = <A, E>(schema: Schema.Codec<A, E, never, never>, value: A): A => {
  const encoded = Effect.runSync(Schema.encodeEffect(schema)(value));

  return Effect.runSync(Schema.decodeEffect(schema)(encoded));
};

describe("tax exemptions and reverse-charge VAT", () => {
  it.effect("zero-rates EU reverse-charge VAT and records an audit entry", () =>
    Effect.gen(function* () {
      const exemption = Tax.reverseChargeExemption({
        certificateId: "rc-eu-1",
        regime: "eu",
        customerVatId: "DE123456789",
        customerId: "customer-1",
        jurisdiction: "DE",
      });

      const state = makeState(EUR, [makeLine("line-1", makeMoney(EUR, 11900n))], exemption);
      const result = yield* Pipeline.evaluate(Tax.rule(vatTable(0.19)), state);
      const audit = result.taxAudit?.[0];

      expect(result.taxLines.length).toBe(0);
      expect((yield* Ledger.tax(result)).amount).toBe(0n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(11900n);
      expect(result.taxAudit?.length).toBe(1);
      expect(audit?.kind).toBe("reverse-charge");
      expect(audit?.regime).toBe("eu");
      expect(audit?.certificateId).toBe("rc-eu-1");
      expect(audit?.customerVatId).toBe("DE123456789");
      expect(audit?.base.amount).toBe(11900n);
      expect(audit?.amount.amount).toBe(0n);
    }),
  );

  it.effect("zero-rates UK reverse-charge VAT with an audit record", () =>
    Effect.gen(function* () {
      const exemption = Tax.reverseChargeExemption({
        certificateId: "rc-uk-1",
        regime: "uk",
        customerVatId: "GB123456789",
        orderId: "order-1",
      });

      const state = makeState(GBP, [makeLine("line-1", makeMoney(GBP, 12000n))]);
      const result = yield* Pipeline.evaluate(Tax.rule(vatTable(0.2), { exemption }), state);
      const audit = result.taxAudit?.[0];

      expect(result.taxLines.length).toBe(0);
      expect((yield* Ledger.tax(result)).amount).toBe(0n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(12000n);
      expect(audit?.kind).toBe("reverse-charge");
      expect(audit?.regime).toBe("uk");
      expect(audit?.certificateId).toBe("rc-uk-1");
      expect(audit?.amount.amount).toBe(0n);
    }),
  );

  it.effect("zero-rates exempt orders with customer certificate metadata", () =>
    Effect.gen(function* () {
      const exemption = Tax.customerExemption({
        certificateId: "exempt-1",
        reason: "resale",
        customerId: "customer-2",
        jurisdiction: "US",
      });

      const state = makeState(USD, [
        makeLine("line-1", makeMoney(USD, 5000n)),
        makeLine("line-2", makeMoney(USD, 2500n)),
      ]);

      const result = yield* Pipeline.evaluate(Tax.rule(exclusiveTable(0.1), { exemption }), state);

      expect(result.taxLines.length).toBe(0);
      expect(result.taxAudit?.length).toBe(2);
      expect(
        Array.every(
          result.taxAudit ?? [],
          (audit) =>
            audit.kind === "exemption" &&
            audit.reason === "resale" &&
            audit.certificateId === "exempt-1" &&
            audit.scope === "customer" &&
            Money.isZero(audit.amount),
        ),
      ).toBe(true);
      expect((yield* Ledger.tax(result)).amount).toBe(0n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(7500n);
    }),
  );

  it.effect("attaches exemptions as a pricing rule before tax", () =>
    Effect.gen(function* () {
      const exemption = Tax.orderExemption({
        certificateId: "order-exempt-1",
        reason: "export",
        orderId: "order-9",
      });

      const state = makeState(EUR, [makeLine("line-1", makeMoney(EUR, 8000n))]);

      const result = yield* Pipeline.evaluate(
        Rule.sequence([Tax.exempt(exemption), Tax.rule(vatTable(0.19))]),
        state,
      );

      expect(result.taxExemption?.certificateId).toBe("order-exempt-1");
      expect(result.taxLines.length).toBe(0);
      expect(result.taxAudit?.[0]?.kind).toBe("exemption");
      expect(result.taxAudit?.[0]?.scope).toBe("order");
    }),
  );
});

interface ExemptionCase {
  readonly currency: Currency;
  readonly amounts: ReadonlyArray<bigint>;
  readonly mode: "exempt" | "reverse-charge-eu" | "reverse-charge-uk";
  readonly rate: number;
}

const currencyChoices: ReadonlyArray<Currency> = [USD, EUR, GBP];

const currencyArb = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))),
  (index) => currencyChoices[index] ?? USD,
);

const amountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 100n, maximum: 50000n })),
);

const exemptionLinesArb = Arbitrary.array(amountArb, { minLength: 1, maxLength: 4 });

const taxModeArb = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))),
  (index): ExemptionCase["mode"] => {
    if (index === 0) {
      return "exempt";
    }

    return index === 1 ? "reverse-charge-eu" : "reverse-charge-uk";
  },
);

const rateChoices: ReadonlyArray<number> = [0, 0.05, 0.1, 0.19, 0.2];

const rateArb = Arbitrary.map(
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))),
  (index) => rateChoices[index] ?? 0,
);

const exemptionCaseArb: Arbitrary.Arbitrary<ExemptionCase> = Arbitrary.map(
  Arbitrary.all([currencyArb, exemptionLinesArb, taxModeArb, rateArb]),
  ([currency, amounts, mode, rate]) => ({ currency, amounts, mode, rate }),
);

const exemptionFor = (value: ExemptionCase): Model.TaxExemption => {
  if (value.mode === "exempt") {
    return Tax.orderExemption({
      certificateId: "exempt-property",
      reason: "resale",
      jurisdiction: "US",
    });
  }

  const regime = value.mode === "reverse-charge-eu" ? "eu" : "uk";

  return Tax.reverseChargeExemption({
    certificateId: "reverse-charge-property",
    regime,
    customerVatId: regime === "uk" ? "GB999999999" : "DE999999999",
  });
};

describe("tax exemption properties", () => {
  it.effect.prop(
    "always zero-rates exempt and reverse-charge orders with audit records",
    { raw: exemptionCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const lines = Array.map(raw.amounts, (amount, index) =>
          makeLine(`line-${index + 1}`, makeMoney(raw.currency, amount)),
        );

        const exemption = exemptionFor(raw);
        const taxTable = raw.currency === USD ? exclusiveTable(raw.rate) : vatTable(raw.rate);

        const result = yield* Pipeline.evaluate(
          Tax.rule(taxTable, { exemption }),
          makeState(raw.currency, lines),
        );

        const tax = yield* Ledger.tax(result);
        const grandTotal = yield* Ledger.grandTotal(result);
        const gross = yield* Ledger.gross(result);
        const audits = result.taxAudit ?? [];
        const expectedKind = raw.mode === "exempt" ? "exemption" : "reverse-charge";

        const expectedCertificate =
          raw.mode === "exempt" ? "exempt-property" : "reverse-charge-property";

        return (
          result.taxLines.length === 0 &&
          Money.isZero(tax) &&
          Money.equal(grandTotal, gross) &&
          audits.length === lines.length &&
          Array.every(
            audits,
            (audit, index) =>
              audit.kind === expectedKind &&
              audit.certificateId === expectedCertificate &&
              audit.lineId === `line-${index + 1}` &&
              Money.isZero(audit.amount) &&
              audit.base.amount >= 0n,
          )
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-tax-fx" } },
  );
});

describe("tax exemption expiry and scope validation", () => {
  it.effect("does not zero-rate expired certificates when asOf is past expiry", () =>
    Effect.gen(function* () {
      const exemption = Tax.orderExemption({
        certificateId: "expired-1",
        reason: "resale",
        orderId: "order-1",
        expiresAt: DateTime.makeUnsafe("2024-01-01T00:00:00.000Z"),
      });

      const state = makeState(EUR, [makeLine("line-1", makeMoney(EUR, 11900n))]);

      const result = yield* Pipeline.evaluate(
        Tax.rule(vatTable(0.19), {
          exemption,
          asOf: DateTime.makeUnsafe("2025-01-01T00:00:00.000Z"),
        }),
        state,
      );

      expect(result.taxLines.length).toBe(1);
      expect(result.taxLines[0]?.amount.amount).toBe(1900n);
      expect(result.taxAudit).toEqual([]);
    }),
  );

  it.effect("checks expiry against the Clock when asOf is omitted", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(
        DateTime.makeUnsafe("2025-01-01T00:00:00.000Z").pipe(DateTime.toEpochMillis),
      );

      const expired = Tax.orderExemption({
        certificateId: "expired-clock",
        reason: "resale",
        orderId: "order-1",
        expiresAt: DateTime.makeUnsafe("2000-01-01T00:00:00.000Z"),
      });

      const future = Tax.orderExemption({
        certificateId: "future-clock",
        reason: "resale",
        orderId: "order-2",
        expiresAt: DateTime.makeUnsafe("2999-01-01T00:00:00.000Z"),
      });

      const state = makeState(EUR, [makeLine("line-1", makeMoney(EUR, 11900n))]);

      const expiredResult = yield* Pipeline.evaluate(
        Tax.rule(vatTable(0.19), { exemption: expired }),
        state,
      );

      const futureResult = yield* Pipeline.evaluate(
        Tax.rule(vatTable(0.19), { exemption: future }),
        state,
      );

      expect(expiredResult.taxLines.length).toBe(1);
      expect(expiredResult.taxLines[0]?.amount.amount).toBe(1900n);
      expect(futureResult.taxLines.length).toBe(0);
      expect(futureResult.taxAudit?.[0]?.kind).toBe("exemption");
    }),
  );

  it.effect("rejects certificates whose scope does not match their identities", () =>
    Effect.gen(function* () {
      const wrongCustomerScope = Tax.exemption({
        certificateId: "scope-customer",
        reason: "resale",
        scope: "customer",
        orderId: "order-1",
      });

      const wrongOrderScope = Tax.exemption({
        certificateId: "scope-order",
        reason: "resale",
        scope: "order",
        customerId: "customer-1",
      });

      const state = makeState(USD, [makeLine("line-1", makeMoney(USD, 10000n))]);

      const customerResult = yield* Pipeline.evaluate(
        Tax.rule(exclusiveTable(0.1), { exemption: wrongCustomerScope }),
        state,
      );

      const orderResult = yield* Pipeline.evaluate(
        Tax.rule(exclusiveTable(0.1), { exemption: wrongOrderScope }),
        state,
      );

      expect(customerResult.taxLines.length).toBe(1);
      expect(customerResult.taxLines[0]?.amount.amount).toBe(1000n);
      expect(customerResult.taxAudit).toEqual([]);
      expect(orderResult.taxLines.length).toBe(1);
      expect(orderResult.taxLines[0]?.amount.amount).toBe(1000n);
      expect(orderResult.taxAudit).toEqual([]);
    }),
  );
});

describe("shelf-price-locked tax-inclusive calculation", () => {
  it.effect("backs VAT out while keeping the shelf price fixed", () =>
    Effect.gen(function* () {
      const shelfPrice = makeMoney(GBP, 12000n);
      const breakdown = yield* Tax.shelfPriceInclusive(shelfPrice, 0.2);

      expect(breakdown.locked).toBe(true);
      expect(breakdown.shelfPrice.amount).toBe(12000n);
      expect(breakdown.net.amount).toBe(10000n);
      expect(breakdown.tax.amount).toBe(2000n);
      expect(breakdown.net.amount + breakdown.tax.amount).toBe(breakdown.shelfPrice.amount);
    }),
  );

  it.effect("locks the shelf price even when configured rates are exclusive", () =>
    Effect.gen(function* () {
      const state = makeState(GBP, [makeLine("line-1", makeMoney(GBP, 12000n))]);

      const result = yield* Pipeline.evaluate(
        Tax.rule(exclusiveTable(0.2), { shelfPriceLocked: true }),
        state,
      );

      const taxLine = result.taxLines[0];

      expect(taxLine?.included).toBe(true);
      expect(taxLine?.base.amount).toBe(10000n);
      expect(taxLine?.amount.amount).toBe(2000n);
      expect((yield* Ledger.grandTotal(result)).amount).toBe(12000n);
    }),
  );

  it.effect("keeps shelf price locked across different VAT rates", () =>
    Effect.gen(function* () {
      const state = makeState(GBP, [makeLine("line-1", makeMoney(GBP, 12000n))]);

      const at20 = yield* Pipeline.evaluate(
        Tax.rule(exclusiveTable(0.2), { shelfPriceLocked: true }),
        state,
      );

      const at25 = yield* Pipeline.evaluate(
        Tax.rule(exclusiveTable(0.25), { shelfPriceLocked: true }),
        state,
      );

      expect((yield* Ledger.grandTotal(at20)).amount).toBe(12000n);
      expect((yield* Ledger.grandTotal(at25)).amount).toBe(12000n);
      expect(at20.taxLines[0]?.amount.amount).toBe(2000n);
      expect(at25.taxLines[0]?.amount.amount).toBe(2400n);
      expect(at25.taxLines[0]?.base.amount).toBe(9600n);
    }),
  );
});

interface ShelfCase {
  readonly amount: bigint;
  readonly rate: number;
  readonly discount: bigint;
}

const shelfAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 100n, maximum: 50000n })),
);

const shelfDiscountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 99n })),
);

const shelfCaseArb: Arbitrary.Arbitrary<ShelfCase> = Arbitrary.map(
  Arbitrary.all([shelfAmountArb, rateArb, shelfDiscountArb]),
  ([amount, rate, discount]) => ({ amount, rate, discount }),
);

describe("shelf-price lock properties", () => {
  it.effect.prop(
    "preserves total shelf price and exact net-plus-tax decomposition",
    { raw: shelfCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const state = Model.PricingState.make({
          currency: GBP,
          lines: [makeLine("line-1", makeMoney(GBP, raw.amount))],
          adjustments: [
            Model.Adjustment.make({
              id: "discount-1",
              label: "Discount",
              amount: makeMoney(GBP, raw.discount),
              lineId: "line-1",
            }),
          ],
          taxLines: [],
          fees: [],
          tips: [],
          rounding: [],
        });

        const result = yield* Pipeline.evaluate(
          Tax.rule(exclusiveTable(raw.rate), { shelfPriceLocked: true }),
          state,
        );

        const gross = yield* Ledger.gross(result);
        const discounts = yield* Ledger.discounts(result);
        const expectedTotal = yield* Money.subtract(gross, discounts);
        const grandTotal = yield* Ledger.grandTotal(result);
        const afterDiscount = raw.amount - raw.discount;
        const taxLines = result.taxLines;

        return (
          Money.equal(grandTotal, expectedTotal) &&
          Array.every(taxLines, (taxLine) => {
            const baseAndTax = taxLine.base.amount + taxLine.amount.amount;

            return (
              taxLine.included &&
              taxLine.amount.amount >= 0n &&
              taxLine.base.amount >= 0n &&
              baseAndTax === afterDiscount
            );
          })
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-tax-fx" } },
  );
});

describe("FX snapshots and conversions", () => {
  const rate = Rational.makeUnsafe(9n, 10n);

  const fx = Fx.snapshot({
    presentmentCurrency: USD,
    settlementCurrency: EUR,
    rate,
    refundPolicy: "original-rate",
  });

  it("locks presentment, settlement, exact rate and refund policy on receipts", () => {
    const receipt = Model.ReceiptSnapshot.make({
      currency: USD,
      lines: [makeLine("line-1", makeMoney(USD, 1000n))],
      adjustments: [],
      taxLines: [],
      fees: [],
      tips: [],
      rounding: [],
      totals: Model.Totals.make({
        gross: makeMoney(USD, 1000n),
        discounts: makeMoney(USD, 0n),
        fees: makeMoney(USD, 0n),
        tax: makeMoney(USD, 0n),
        rounding: makeMoney(USD, 0n),
        tip: makeMoney(USD, 0n),
        grandTotal: makeMoney(USD, 1000n),
      }),
      fx,
    });

    expect(receipt.fx?.rate.numerator).toBe(9n);
    expect(receipt.fx?.rate.denominator).toBe(10n);
    expect(receipt.fx?.refundPolicy).toBe("original-rate");
    expect(receipt.fx?.settlementCurrency.code).toBe("EUR");
    expect(Equal.equals(roundTrip(Model.ReceiptSnapshot, receipt), receipt)).toBe(true);
  });

  it("round-trips exact rational FX snapshots through Schema", () => {
    const exact = Fx.snapshot({
      presentmentCurrency: USD,
      settlementCurrency: JPY,
      rate: Rational.makeUnsafe(1n, 3n),
      refundPolicy: "spot-rate",
    });

    const decoded = roundTrip(Fx.FxSnapshot, exact);

    expect(decoded.rate.numerator).toBe(1n);
    expect(decoded.rate.denominator).toBe(3n);
    expect(decoded.refundPolicy).toBe("spot-rate");
    expect(Equal.equals(decoded, exact)).toBe(true);
  });

  it.effect("converts presentment to settlement and back", () =>
    Effect.gen(function* () {
      const presentment = makeMoney(USD, 10000n);
      const settlement = yield* Fx.toSettlement(fx, presentment);
      const back = yield* Fx.toPresentment(fx, settlement);

      expect(settlement.currency.code).toBe("EUR");
      expect(settlement.amount).toBe(9000n);
      expect(back.currency.code).toBe("USD");
      expect(back.amount).toBe(10000n);
      expect((yield* Fx.convert(presentment, fx)).amount).toBe(9000n);
      expect((yield* Fx.convert(fx, settlement)).amount).toBe(10000n);
    }),
  );

  it.effect("uses original rate or spot rate for refunds per policy", () =>
    Effect.gen(function* () {
      const spotPolicy = Fx.snapshot({
        presentmentCurrency: USD,
        settlementCurrency: EUR,
        rate,
        refundPolicy: "spot-rate",
      });

      const spotRate = Rational.makeUnsafe(1n, 1n);
      const presentment = makeMoney(USD, 10000n);

      expect((yield* Fx.refundToSettlement(fx, presentment, spotRate)).amount).toBe(9000n);
      expect((yield* Fx.refundToSettlement(spotPolicy, presentment, spotRate)).amount).toBe(10000n);
      const spotWithoutRate = yield* Fx.refundRate(spotPolicy).pipe(Effect.flip);

      expect(Predicate.isTagged(spotWithoutRate, "InvalidPricingStateError")).toBe(true);
    }),
  );

  it.effect("rejects currency mismatches and non-positive rates", () =>
    Effect.gen(function* () {
      const mismatch = yield* Fx.toSettlement(fx, makeMoney(EUR, 1000n)).pipe(Effect.flip);

      expect(Predicate.isTagged(mismatch, "CurrencyMismatchError")).toBe(true);

      const invalid = Fx.snapshot({
        presentmentCurrency: USD,
        settlementCurrency: EUR,
        rate: Rational.makeUnsafe(0n, 1n),
        refundPolicy: "original-rate",
      });

      const zero = yield* Fx.toSettlement(invalid, makeMoney(USD, 1000n)).pipe(Effect.flip);

      expect(Predicate.isTagged(zero, "InvalidPricingStateError")).toBe(true);
    }),
  );
});

interface FxCase {
  readonly amount: bigint;
  readonly numerator: bigint;
  readonly denominator: bigint;
}

const fxAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 100000n })),
);

const fxRateChoices: ReadonlyArray<readonly [bigint, bigint]> = [
  [1n, 1n],
  [5n, 4n],
  [9n, 10n],
  [11n, 10n],
  [7n, 8n],
  [3n, 2n],
];

const fxRateIndexArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
);

const fxCaseArb: Arbitrary.Arbitrary<FxCase> = Arbitrary.map(
  Arbitrary.all([fxAmountArb, fxRateIndexArb]),
  ([amount, index]): FxCase => {
    const pair = fxRateChoices[index] ?? [1n, 1n];

    return { amount, numerator: pair[0], denominator: pair[1] };
  },
);

describe("FX conversion properties", () => {
  it.effect.prop(
    "matches exact rational conversion and preserves currency direction",
    { raw: fxCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const rate = Rational.makeUnsafe(raw.numerator, raw.denominator);

        const snapshot = Fx.snapshot({
          presentmentCurrency: USD,
          settlementCurrency: EUR,
          rate,
          refundPolicy: "original-rate",
        });

        const presentment = makeMoney(USD, raw.amount);
        const settlement = yield* Fx.toSettlement(snapshot, presentment);
        const expected = yield* Convert.convert(presentment, EUR, rate);
        const back = yield* Fx.toPresentment(snapshot, settlement);
        const delta = back.amount - presentment.amount;
        const refundRate = yield* Fx.refundRate(snapshot);

        return (
          settlement.currency.code === "EUR" &&
          Money.equal(settlement, expected) &&
          back.currency.code === "USD" &&
          delta >= -1n &&
          delta <= 1n &&
          Equal.equals(refundRate, rate)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-tax-fx" } },
  );

  it.effect.prop(
    "converts zero exactly and respects spot refund rates",
    { raw: fxCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const rate = Rational.makeUnsafe(raw.numerator, raw.denominator);
        const spot = Rational.makeUnsafe(raw.denominator, raw.numerator);

        const original = Fx.snapshot({
          presentmentCurrency: GBP,
          settlementCurrency: EUR,
          rate,
          refundPolicy: "original-rate",
        });

        const spotPolicy = Fx.snapshot({
          presentmentCurrency: GBP,
          settlementCurrency: EUR,
          rate,
          refundPolicy: "spot-rate",
        });

        const zero = makeMoney(GBP, 0n);
        const amount = makeMoney(GBP, raw.amount);
        const zeroConverted = yield* Fx.toSettlement(original, zero);
        const originalRefund = yield* Fx.refundToSettlement(original, amount, spot);
        const spotRefund = yield* Fx.refundToSettlement(spotPolicy, amount, spot);
        const expectedOriginal = yield* Convert.convert(amount, EUR, rate);
        const expectedSpot = yield* Convert.convert(amount, EUR, spot);

        return (
          Money.isZero(zeroConverted) &&
          Money.equal(originalRefund, expectedOriginal) &&
          Money.equal(spotRefund, expectedSpot)
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-tax-fx" } },
  );
});
