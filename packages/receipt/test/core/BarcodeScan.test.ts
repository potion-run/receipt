// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import assert from "node:assert/strict";
import * as Arbitrary from "effect/Arbitrary";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as Gs1 from "../../src/barcode/Gs1.ts";
import * as BarcodeScan from "../../src/BarcodeScan.ts";
import * as Model from "../../src/Model.ts";
import { EUR } from "../../src/money/currencies/EUR.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Count from "../../src/units/Count.ts";
import * as Mass from "../../src/units/Mass.ts";
import * as Quantity from "../../src/units/Quantity.ts";

const run = <A, E>(effect: Effect.Effect<A, E>): A => effect.pipe(Effect.runSync);

const runError = <A, E>(effect: Effect.Effect<A, E>): E => effect.pipe(Effect.flip, Effect.runSync);

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 30,
      seed: "recipt-barcode-scan",
    }),
  );

  expect(result._tag).toBe("Passed");
};

const isoDate = (date: DateTime.Utc): string => DateTime.formatIsoDateUtc(date);

const weightGramsBarcode = "2012345012509";

const weightGramsPrefix02Barcode = "0212345012505";

const weightKilogramsCheckedBarcode = "2012345125032";

const priceMinorUnitsBarcode = "2012345004993";

const priceCheckedBarcode = "2012345049987";

const gramsItem = (): BarcodeScan.Gs1TradeItem =>
  run(
    BarcodeScan.fromGs1Message(
      run(Gs1.parseHri("(01)09506000134352(10)ABC123(21)SER.1(17)261231(3103)001250")),
      { referenceYear: 2025 },
    ),
  );

describe("UPC-A random-weight UPC", () => {
  it("computes the exact GS1 4-digit price check digit", () => {
    expect(BarcodeScan.computeUpcPriceCheckDigit("0499")).toBe("8");
    expect(BarcodeScan.computeUpcPriceCheckDigit("1234")).toBe("9");
    expect(BarcodeScan.computeUpcPriceCheckDigit("0000")).toBe("0");
    expect(BarcodeScan.computeUpcPriceCheckDigit("499")).toBe("");
    expect(BarcodeScan.computeUpcPriceCheckDigit("04a9")).toBe("");
  });

  it("parses a standard 4-digit price UPC-A with price and GTIN check digits", () => {
    const parsed = run(BarcodeScan.parseUpcVariablePrice("212345804995", USD));

    expect(parsed.plu).toBe("12345");
    expect(parsed.priceDigits).toBe("0499");
    expect(parsed.priceCheckDigit).toBe("8");
    expect(parsed.gtinCheckDigit).toBe("5");
    expect(parsed.price.amount).toBe(499n);
    expect(parsed.price.scale).toBe(2);
    expect(Equal.equals(parsed.price, run(Money.fromMinorUnits(USD, 499n)))).toBe(true);
  });

  it("parses the 5-digit price variant when no price check digit is present", () => {
    const parsed = run(
      BarcodeScan.parseUpcVariablePrice("212345123454", EUR, { hasPriceCheckDigit: false }),
    );

    expect(parsed.plu).toBe("12345");
    expect(parsed.priceDigits).toBe("12345");
    expect(parsed.priceCheckDigit).toBeUndefined();
    expect(parsed.gtinCheckDigit).toBe("4");
    expect(parsed.price.amount).toBe(12345n);
    expect(parsed.price.currency.code).toBe("EUR");
    expect(parsed.price.scale).toBe(2);
  });

  it("rejects mismatched GTIN and price check digits", () => {
    const gtinError = runError(BarcodeScan.parseUpcVariablePrice("212345804996", USD));
    const priceError = runError(BarcodeScan.parseUpcVariablePrice("212345704998", USD));

    assert(Predicate.isTagged(gtinError, "InvalidCheckDigitError"));
    assert(Predicate.isTagged(priceError, "InvalidCheckDigitError"));
    expect(gtinError.expected).toBe("5");
    expect(gtinError.actual).toBe("6");
    expect(priceError.expected).toBe("8");
    expect(priceError.actual).toBe("7");
  });

  it("rejects non-prefix-2 and malformed UPC-A codes", () => {
    expect(runError(BarcodeScan.parseUpcVariablePrice("123456789999", USD))._tag).toBe(
      "InvalidBarcodeDataError",
    );
    expect(runError(BarcodeScan.parseUpcVariablePrice("21234580499", USD))._tag).toBe(
      "InvalidBarcodeDataError",
    );
    expect(runError(BarcodeScan.parseUpcVariablePrice("21234580499A", USD))._tag).toBe(
      "InvalidBarcodeDataError",
    );
  });
});

describe("EAN-13 variable measure and price templates", () => {
  it("parses weight in grams with prefixes 20-29 and 02", () => {
    const grams = run(BarcodeScan.parseEan13Variable(weightGramsBarcode, BarcodeScan.weightGrams));

    const prefix02 = run(
      BarcodeScan.parseEan13Variable(weightGramsPrefix02Barcode, BarcodeScan.weightGrams),
    );

    expect(grams.prefix).toBe("20");
    expect(grams.plu).toBe("12345");
    expect(grams.rawValue).toBe("01250");
    expect(grams.dataDigits).toBe("01250");
    expect(grams.gtinCheckDigit).toBe("9");
    assert(grams.mass !== undefined);
    expect(Equal.equals(grams.mass, Mass.g(1250))).toBe(true);
    expect(Equal.equals(Mass.toGrams(grams.mass), Mass.g(1250))).toBe(true);
    expect(prefix02.prefix).toBe("02");
    expect(prefix02.plu).toBe("12345");
    assert(prefix02.mass !== undefined);
    expect(Equal.equals(prefix02.mass, Mass.g(1250))).toBe(true);
  });

  it("parses kilograms with default and custom decimal places", () => {
    const kilograms = run(
      BarcodeScan.parseEan13Variable(weightGramsBarcode, BarcodeScan.weightKilograms),
    );

    expect(kilograms.kind).toBe("weight-kilograms");
    expect(kilograms.plu).toBe("12345");
    expect(kilograms.rawValue).toBe("01250");
    assert(kilograms.mass !== undefined);
    expect(Equal.equals(kilograms.mass, Mass.kg("1.25"))).toBe(true);
    expect(Equal.equals(kilograms.mass, Mass.g(1250))).toBe(true);

    const customTemplate = BarcodeScan.Ean13VariableTemplate.make({
      name: "weightKilogramsHundredths",
      prefixes: ["20"],
      kind: "weight-kilograms",
      decimals: 2,
    });

    const custom = run(BarcodeScan.parseEan13Variable(weightGramsBarcode, customTemplate));

    assert(custom.mass !== undefined);
    expect(Equal.equals(custom.mass, Mass.kg("12.5"))).toBe(true);
  });

  it("validates optional internal weight and price check digits", () => {
    const checkedWeightTemplate = BarcodeScan.Ean13VariableTemplate.make({
      name: "weightKilogramsChecked",
      prefixes: ["20"],
      kind: "weight-kilograms",
      decimals: 3,
      internalCheckDigit: true,
    });

    const checkedWeight = run(
      BarcodeScan.parseEan13Variable(weightKilogramsCheckedBarcode, checkedWeightTemplate),
    );

    expect(checkedWeight.internalCheckDigit).toBe("3");
    expect(checkedWeight.dataDigits).toBe("1250");
    assert(checkedWeight.mass !== undefined);
    expect(Equal.equals(checkedWeight.mass, Mass.kg("1.25"))).toBe(true);

    const checkedPriceTemplate = BarcodeScan.Ean13VariableTemplate.make({
      name: "priceMinorUnitsChecked",
      prefixes: ["20"],
      kind: "price-minor-units",
      internalCheckDigit: true,
    });

    const checkedPrice = run(
      BarcodeScan.parseEan13Variable(priceCheckedBarcode, checkedPriceTemplate, USD),
    );

    expect(checkedPrice.internalCheckDigit).toBe("8");
    expect(checkedPrice.dataDigits).toBe("0499");
    assert(checkedPrice.price !== undefined);
    expect(checkedPrice.price.amount).toBe(499n);

    const wrongInternal = runError(
      BarcodeScan.parseEan13Variable("2012345125049", checkedWeightTemplate),
    );

    assert(Predicate.isTagged(wrongInternal, "InvalidCheckDigitError"));
    expect(wrongInternal.expected).toBe("3");
    expect(wrongInternal.actual).toBe("4");

    const wrongPriceCheck = runError(
      BarcodeScan.parseEan13Variable("2012345049970", checkedPriceTemplate, USD),
    );

    assert(Predicate.isTagged(wrongPriceCheck, "InvalidCheckDigitError"));
    expect(wrongPriceCheck.expected).toBe("8");
    expect(wrongPriceCheck.actual).toBe("7");
  });

  it("parses price in currency minor units and requires a currency", () => {
    const parsed = run(
      BarcodeScan.parseEan13Variable(priceMinorUnitsBarcode, BarcodeScan.priceMinorUnits, USD),
    );

    expect(parsed.kind).toBe("price-minor-units");
    expect(parsed.plu).toBe("12345");
    expect(parsed.rawValue).toBe("00499");
    expect(parsed.gtinCheckDigit).toBe("3");
    assert(parsed.price !== undefined);
    expect(parsed.price.amount).toBe(499n);
    expect(parsed.price.scale).toBe(2);
    expect(Equal.equals(parsed.price, run(Money.fromMinorUnits(USD, 499n)))).toBe(true);

    const missingCurrency = runError(
      BarcodeScan.parseEan13Variable(priceMinorUnitsBarcode, BarcodeScan.priceMinorUnits),
    );

    assert(Predicate.isTagged(missingCurrency, "InvalidPricingStateError"));
    expect(missingCurrency.field).toBe("currency");
  });

  it("rejects invalid GTIN check digits and unsupported prefixes", () => {
    const badGtin = runError(
      BarcodeScan.parseEan13Variable("2012345012508", BarcodeScan.weightGrams),
    );

    const badPrefix = runError(
      BarcodeScan.parseEan13Variable("1912345012503", BarcodeScan.weightGrams),
    );

    const malformed = runError(
      BarcodeScan.parseEan13Variable("20123450125", BarcodeScan.weightGrams),
    );

    assert(Predicate.isTagged(badGtin, "InvalidCheckDigitError"));
    expect(badGtin.expected).toBe("9");
    expect(badGtin.actual).toBe("8");
    expect(badPrefix._tag).toBe("InvalidBarcodeDataError");
    expect(malformed._tag).toBe("InvalidBarcodeDataError");
  });
});

describe("GS1 date decoding", () => {
  it("resolves day 00 to the last day of leap and non-leap months", () => {
    const leap = run(BarcodeScan.parseGs1Date("240200", { referenceYear: 2025 }));
    const nonLeap = run(BarcodeScan.parseGs1Date("250200", { referenceYear: 2025 }));
    const endOfJanuary = run(BarcodeScan.parseGs1Date("240131", { referenceYear: 2025 }));

    expect(isoDate(leap)).toBe("2024-02-29");
    expect(isoDate(nonLeap)).toBe("2025-02-28");
    expect(isoDate(endOfJanuary)).toBe("2024-01-31");
  });

  it("applies the sliding century window around the reference year", () => {
    const past = run(BarcodeScan.parseGs1Date("991231", { referenceYear: 2026 }));
    const present = run(BarcodeScan.parseGs1Date("261231", { referenceYear: 2026 }));
    const early = run(BarcodeScan.parseGs1Date("001231", { referenceYear: 2026 }));
    const futureWindow = run(BarcodeScan.parseGs1Date("761231", { referenceYear: 2026 }));

    expect(isoDate(past)).toBe("1999-12-31");
    expect(isoDate(present)).toBe("2026-12-31");
    expect(isoDate(early)).toBe("2000-12-31");
    expect(isoDate(futureWindow)).toBe("2076-12-31");
  });

  it("defaults to the current UTC year when no referenceYear is supplied", () => {
    const date = run(BarcodeScan.parseGs1Date("240229"));

    expect(isoDate(date)).toBe("2024-02-29");
  });

  it("rejects malformed, invalid month, and out-of-range day values", () => {
    const short = runError(BarcodeScan.parseGs1Date("2402", { referenceYear: 2025 }));
    const month = runError(BarcodeScan.parseGs1Date("241301", { referenceYear: 2025 }));
    const feb30 = runError(BarcodeScan.parseGs1Date("250230", { referenceYear: 2025 }));
    const apr31 = runError(BarcodeScan.parseGs1Date("250431", { referenceYear: 2025 }));
    const letters = runError(BarcodeScan.parseGs1Date("24AB01", { referenceYear: 2025 }));

    expect(short._tag).toBe("InvalidGs1DataError");
    expect(month._tag).toBe("InvalidGs1DataError");
    expect(feb30._tag).toBe("InvalidGs1DataError");
    expect(apr31._tag).toBe("InvalidGs1DataError");
    expect(letters._tag).toBe("InvalidGs1DataError");
  });
});

describe("GS1 commerce projection", () => {
  it("maps 3103 fixed weight to 1250 grams and 3203 to pounds", () => {
    const item = gramsItem();

    const pounds = run(
      BarcodeScan.fromGs1Message(run(Gs1.parseHri("(01)09506000134352(3203)001250")), {
        referenceYear: 2025,
      }),
    );

    expect(item.gtin).toBe("09506000134352");
    expect(item.batch).toBe("ABC123");
    expect(item.serial).toBe("SER.1");
    assert(item.expiryDate !== undefined);
    expect(isoDate(item.expiryDate)).toBe("2026-12-31");
    assert(item.netWeight !== undefined);
    expect(Equal.equals(item.netWeight, Mass.kg("1.25"))).toBe(true);
    expect(Equal.equals(Mass.toGrams(item.netWeight), Mass.g(1250))).toBe(true);
    expect(item.raw.elements.length).toBe(5);
    assert(pounds.netWeight !== undefined);
    expect(Equal.equals(pounds.netWeight, Mass.lb("1.25"))).toBe(true);
  });

  it("maps production, best-before, count, and contained GTIN elements", () => {
    const item = run(
      BarcodeScan.fromGs1Message(
        run(Gs1.parseHri("(02)09506000134352(11)250101(15)250200(37)12(10)LOT-9(21)SER-9")),
        { referenceYear: 2025 },
      ),
    );

    expect(item.gtin).toBe("09506000134352");
    expect(item.batch).toBe("LOT-9");
    expect(item.serial).toBe("SER-9");
    expect(item.count).toBe(12);
    assert(item.productionDate !== undefined);
    expect(isoDate(item.productionDate)).toBe("2025-01-01");
    assert(item.bestBeforeDate !== undefined);
    expect(isoDate(item.bestBeforeDate)).toBe("2025-02-28");
  });

  it("maps 392n amount payable with exact decimal scales", () => {
    const usd = run(
      BarcodeScan.fromGs1Message(run(Gs1.parseHri("(01)09506000134352(3922)1234")), {
        currency: USD,
        referenceYear: 2025,
      }),
    );

    const usdThousandths = run(
      BarcodeScan.fromGs1Message(run(Gs1.parseHri("(01)09506000134352(3923)12345")), {
        currency: USD,
        referenceYear: 2025,
      }),
    );

    const eurWhole = run(
      BarcodeScan.fromGs1Message(run(Gs1.parseHri("(01)09506000134352(3920)1234")), {
        currency: EUR,
        referenceYear: 2025,
      }),
    );

    assert(usd.price !== undefined);
    expect(usd.price.amount).toBe(1234n);
    expect(usd.price.scale).toBe(2);
    expect(run(Money.toDecimal(usd.price))).toBe("12.34");
    assert(usdThousandths.price !== undefined);
    expect(usdThousandths.price.amount).toBe(12345n);
    expect(usdThousandths.price.scale).toBe(3);
    expect(run(Money.toDecimal(usdThousandths.price))).toBe("12.345");
    assert(eurWhole.price !== undefined);
    expect(eurWhole.price.amount).toBe(1234n);
    expect(eurWhole.price.scale).toBe(0);
    expect(eurWhole.price.currency.code).toBe("EUR");

    const missingCurrency = runError(
      BarcodeScan.fromGs1Message(run(Gs1.parseHri("(01)09506000134352(3922)1234")), {
        referenceYear: 2025,
      }),
    );

    assert(Predicate.isTagged(missingCurrency, "InvalidPricingStateError"));
    expect(missingCurrency.field).toBe("currency");
  });

  it("decodes GS1 Digital Link payloads into commerce items", () => {
    const uri = "https://id.gs1.org/01/09506000134352/10/ABC123?17=261231&3103=001250";
    const message = run(Gs1.parseDigitalLink(uri));
    const item = run(BarcodeScan.fromGs1Message(message, { referenceYear: 2025 }));

    expect(item.gtin).toBe("09506000134352");
    expect(item.batch).toBe("ABC123");
    assert(item.expiryDate !== undefined);
    expect(isoDate(item.expiryDate)).toBe("2026-12-31");
    assert(item.netWeight !== undefined);
    expect(Equal.equals(item.netWeight, Mass.kg("1.25"))).toBe(true);
  });

  it("round-trips Gs1TradeItem through Schema", () => {
    const item = gramsItem();
    const encoded = run(Schema.encodeEffect(BarcodeScan.Gs1TradeItem)(item));
    const decoded = run(Schema.decodeEffect(BarcodeScan.Gs1TradeItem)(encoded));

    expect(decoded.gtin).toBe(item.gtin);
    expect(decoded.batch).toBe("ABC123");
    assert(decoded.netWeight !== undefined);
    assert(item.netWeight !== undefined);
    expect(Equal.equals(decoded.netWeight, item.netWeight)).toBe(true);
  });

  it("rejects invalid GTIN data in manually constructed messages", () => {
    const message = Gs1.Gs1Message.make({
      elements: [Gs1.Gs1Element.make({ ai: "01", value: "09506000134350" })],
    });

    const error = runError(BarcodeScan.fromGs1Message(message, { referenceYear: 2025 }));

    expect(error._tag).toBe("InvalidGs1DataError");
  });
});

describe("tare deduction", () => {
  it("subtracts 50 g from 1.25 kg exactly", () => {
    const net = run(BarcodeScan.applyTare(Mass.kg("1.25"), Mass.g(50)));

    expect(Equal.equals(net, Mass.kg("1.2"))).toBe(true);
    expect(Equal.equals(Mass.toGrams(net), Mass.g(1200))).toBe(true);
  });

  it("fails when tare exceeds gross by default and clamps to zero on request", () => {
    const error = runError(BarcodeScan.applyTare(Mass.g(100), Mass.g(150)));
    const clamped = run(BarcodeScan.applyTare(Mass.g(100), Mass.g(150), { policy: "clamp-zero" }));

    assert(Predicate.isTagged(error, "InvalidPricingStateError"));
    expect(error.field).toBe("tareWeight");
    expect(Quantity.isZero(clamped)).toBe(true);
    expect(clamped.unit.symbol).toBe("g");
    expect(Equal.equals(clamped, Mass.g(0))).toBe(true);
  });

  it("preserves exact arithmetic for rational masses over 30 generated pairs", () => {
    const nonNegative = Arbitrary.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100000 })),
    );

    const denominator = Arbitrary.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 97 })),
    );

    const pairArbitrary = Arbitrary.map(
      Arbitrary.all([nonNegative, nonNegative, denominator]),
      ([first, second, divisor]) => {
        const low = Math.min(first, second);
        const high = Math.max(first, second);

        return {
          gross: Mass.g(`${high}/${divisor}`),
          tare: Mass.g(`${low}/${divisor}`),
        };
      },
    );

    runProperty(pairArbitrary, (pair) =>
      Effect.gen(function* () {
        const net = yield* BarcodeScan.applyTare(pair.gross, pair.tare);

        return Equal.equals(Quantity.add(net, pair.tare), pair.gross);
      }),
    );
  });
});

describe("trade item line construction", () => {
  it("builds a weighted LineItem from a GS1 item with optional tare and SKU", () => {
    const item = gramsItem();
    const unitPrice = run(Money.fromMinorUnits(USD, 499n));

    const line = run(
      BarcodeScan.toLineItem(item, {
        id: "line-1",
        name: "Apples",
        sku: "APP-1",
        unitPrice,
        tareWeight: Mass.g(50),
      }),
    );

    expect(line.id).toBe("line-1");
    expect(line.sku).toBe("APP-1");
    expect(line.name).toBe("Apples");
    expect(line.modifiers.length).toBe(0);
    expect(Equal.equals(line.unitPrice, unitPrice)).toBe(true);
    expect(Equal.equals(line.quantity, Mass.kg("1.2"))).toBe(true);
  });

  it("builds a counted LineItem and rejects items with no measurable quantity", () => {
    const counted = run(
      BarcodeScan.fromGs1Message(run(Gs1.parseHri("(01)09506000134352(30)3")), {
        referenceYear: 2025,
      }),
    );

    const unitPrice = run(Money.fromMinorUnits(USD, 199n));
    const line = run(BarcodeScan.toLineItem(counted, { id: "line-2", name: "Bananas", unitPrice }));

    const empty = BarcodeScan.Gs1TradeItem.make({
      raw: Gs1.Gs1Message.make({ elements: [] }),
    });

    const error = runError(
      BarcodeScan.toLineItem(empty, { id: "line-3", name: "Unknown", unitPrice }),
    );

    expect(line.sku).toBeUndefined();
    expect(Equal.equals(line.quantity, Count.each(3))).toBe(true);
    expect(line.unitPrice.amount).toBe(199n);
    assert(Predicate.isTagged(error, "InvalidPricingStateError"));
    expect(error.field).toBe("quantity");
    expect(Schema.is(Model.LineItem)(line)).toBe(true);
  });
});
