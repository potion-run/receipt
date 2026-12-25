// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import assert from "node:assert/strict";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { describe, expect, it } from "vitest";
import * as CheckDigit from "../../src/barcode/CheckDigit.ts";
import * as Gs1 from "../../src/barcode/Gs1.ts";

const run = <A, E>(effect: Effect.Effect<A, E>): A => effect.pipe(Effect.runSync);

const runError = <A, E>(effect: Effect.Effect<A, E>): E => effect.pipe(Effect.flip, Effect.runSync);

const element = (ai: string, value: string, decimalPlaces?: number): Gs1.Gs1Element =>
  decimalPlaces === undefined
    ? Gs1.Gs1Element.make({ ai, value })
    : Gs1.Gs1Element.make({ ai, value, decimalPlaces });

const message = (...elements: ReadonlyArray<Gs1.Gs1Element>): Gs1.Gs1Message =>
  Gs1.Gs1Message.make({ elements });

const elementKey = (entry: Gs1.Gs1Element): string =>
  `${entry.ai}:${entry.value}:${entry.decimalPlaces ?? "none"}`;

const messageKey = (value: Gs1.Gs1Message): string =>
  Arr.join(Arr.map(value.elements, elementKey), "|");

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 30,
      seed: "recipt-gs1",
    }),
  );

  expect(result._tag).toBe("Passed");
};

const pad2 = (value: number): string => Str.padStart(String(value), 2, "0");

const digitArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.schema(
  Schema.Literals(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]),
);

const digitsArbitrary = (length: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.map(
    Arbitrary.array(digitArbitrary, { minLength: length, maxLength: length }),
    (digits) => Arr.join(digits, ""),
  );

const gtinArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.map(
  digitsArbitrary(13),
  CheckDigit.ensureGtinCheckDigit,
);

const textArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.map(
  Arbitrary.array(Arbitrary.schema(Schema.Literals(["A", "b", "7", "-", "_", ".", "/", "%"])), {
    minLength: 1,
    maxLength: 12,
  }),
  (chars) => Arr.join(chars, ""),
);

const dateArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 }))),
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 }))),
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 31 }))),
  ]),
  ([year, month, day]) => `${pad2(year)}${pad2(month)}${pad2(day)}`,
);

const gs1MessageArbitrary: Arbitrary.Arbitrary<Gs1.Gs1Message> = Arbitrary.map(
  Arbitrary.all([gtinArbitrary, textArbitrary, textArbitrary, dateArbitrary, digitsArbitrary(6)]),
  ([gtin, lot, serial, date, weight]) =>
    message(
      element("01", gtin),
      element("10", lot),
      element("21", serial),
      element("17", date),
      element("3103", weight, 3),
    ),
);

describe("GS1 element strings", () => {
  it("parses and formats official fixed and variable vectors", () => {
    const hri = "(01)09506000134352(10)ABC123(17)261231";
    const expectedString = "010950600013435210ABC123\x1D17261231";

    const expected = message(
      element("01", "09506000134352"),
      element("10", "ABC123"),
      element("17", "261231"),
    );

    const parsed = run(Gs1.parseHri(hri));

    expect(messageKey(parsed)).toBe(messageKey(expected));
    expect(run(Gs1.formatElementString(parsed))).toBe(expectedString);
    expect(Gs1.formatHri(parsed)).toBe(hri);
    expect(messageKey(run(Gs1.parseElementString(expectedString)))).toBe(messageKey(expected));
  });

  it("strips symbology identifiers and leading FNC1", () => {
    const raw = "010950600013435210ABC123\x1D17261231";

    const expected = message(
      element("01", "09506000134352"),
      element("10", "ABC123"),
      element("17", "261231"),
    );

    const variants = [
      raw,
      `]C1${raw}`,
      `]d2${raw}`,
      `]Q3${raw}`,
      `\x1D${raw}`,
      `\u00CF${raw}`,
      `]C1\u00CF${raw}`,
    ];

    for (const variant of variants) {
      expect(messageKey(run(Gs1.parseElementString(variant)))).toBe(messageKey(expected));
    }
  });

  it("only inserts separators after variable AIs when another element follows", () => {
    const gtin = "09506000134352";

    const chained = message(element("01", gtin), element("10", "ABC123"), element("17", "261231"));

    const variableLast = message(
      element("01", gtin),
      element("17", "261231"),
      element("10", "ABC123"),
    );

    expect(run(Gs1.formatElementString(chained))).toBe("010950600013435210ABC123\x1D17261231");
    expect(run(Gs1.formatElementString(chained, { separator: "|" }))).toBe(
      "010950600013435210ABC123|17261231",
    );
    expect(run(Gs1.formatElementString(variableLast))).toBe("01095060001343521726123110ABC123");
  });

  it("supports every fixed weight, variable weight, and amount AI", () => {
    for (const places of [0, 1, 2, 3, 4, 5]) {
      const parsed = run(Gs1.parseHri(`(310${places})001250(320${places})001250`));

      expect(parsed.elements[0]?.ai).toBe(`310${places}`);
      expect(parsed.elements[0]?.decimalPlaces).toBe(places);
      expect(parsed.elements[1]?.ai).toBe(`320${places}`);
      expect(parsed.elements[1]?.decimalPlaces).toBe(places);
      expect(run(Gs1.formatElementString(parsed))).toBe(`310${places}001250320${places}001250`);
    }

    for (const places of [0, 1, 2, 3]) {
      const parsed = run(Gs1.parseHri(`(392${places})12345`));

      expect(parsed.elements[0]?.decimalPlaces).toBe(places);
      expect(run(Gs1.formatElementString(parsed))).toBe(`392${places}12345`);
    }
  });

  it("validates SSCC, contained GTIN, dates, and variable counts", () => {
    const sscc = CheckDigit.ensureGtinCheckDigit("12345678901234567");
    const parsed = run(Gs1.parseHri(`(00)${sscc}(37)12(30)5`));

    expect(sscc.length).toBe(18);
    expect(messageKey(parsed)).toBe(
      messageKey(message(element("00", sscc), element("37", "12"), element("30", "5"))),
    );
    expect(run(Gs1.formatElementString(parsed))).toBe(`00${sscc}3712\x1D305`);
    expect(messageKey(run(Gs1.parseHri("(02)09506000134352(13)251231(15)260101(11)240101")))).toBe(
      messageKey(
        message(
          element("02", "09506000134352"),
          element("13", "251231"),
          element("15", "260101"),
          element("11", "240101"),
        ),
      ),
    );
  });

  it("rejects invalid GTIN check digits", () => {
    const hriError = runError(Gs1.parseHri("(01)09506000134350"));
    const elementError = runError(Gs1.parseElementString("0109506000134350"));

    assert(Predicate.isTagged(hriError, "InvalidCheckDigitError"));

    expect(hriError.symbology).toBe("gs1");
    expect(hriError.expected).toBe("2");
    expect(hriError.actual).toBe("0");
    expect(Predicate.isTagged(elementError, "InvalidCheckDigitError")).toBe(true);
  });

  it("rejects unknown, duplicate, malformed, and mismatched data cleanly", () => {
    const unknown = runError(Gs1.parseHri("(99)123"));
    const duplicate = runError(Gs1.parseHri("(01)09506000134352(01)09506000134352"));
    const unsupported = runError(Gs1.parseHri("(3106)001250"));
    const badMonth = runError(Gs1.parseHri("(17)261301"));
    const badDay = runError(Gs1.parseHri("(17)261232"));
    const badLength = runError(Gs1.parseElementString("010950600013435"));
    const badText = runError(Gs1.parseHri("(10)ABC 123"));

    const mismatchedDecimal = runError(
      Gs1.formatElementString(message(element("3103", "001250", 2))),
    );

    assert(Predicate.isTagged(unknown, "InvalidGs1DataError"));
    assert(Predicate.isTagged(duplicate, "InvalidGs1DataError"));
    assert(Predicate.isTagged(unsupported, "InvalidGs1DataError"));

    expect(unknown.ai).toBe("99");
    expect(unknown.reason).toContain("unknown");
    expect(duplicate.ai).toBe("01");
    expect(duplicate.reason).toContain("duplicate");
    expect(unsupported.ai).toBe("3106");
    expect(Predicate.isTagged(badMonth, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(badDay, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(badLength, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(badText, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(mismatchedDecimal, "InvalidGs1DataError")).toBe(true);
  });
});

describe("GS1 Digital Link", () => {
  it("round-trips the official Digital Link vector", () => {
    const uri = "https://id.gs1.org/01/09506000134352/10/ABC123?17=261231&3103=001250";

    const expected = message(
      element("01", "09506000134352"),
      element("10", "ABC123"),
      element("17", "261231"),
      element("3103", "001250", 3),
    );

    expect(messageKey(run(Gs1.parseDigitalLink(uri)))).toBe(messageKey(expected));
    expect(run(Gs1.formatDigitalLink("https://id.gs1.org/", expected))).toBe(uri);
  });

  it("supports SSCC primary keys and percent-decoding", () => {
    const sscc = CheckDigit.ensureGtinCheckDigit("12345678901234567");

    const percentMessage = message(
      element("01", "09506000134352"),
      element("10", "A/B-C"),
      element("21", "SER.1"),
    );

    const ssccMessage = message(element("00", sscc), element("10", "LOT1"));

    const percentUri = run(Gs1.formatDigitalLink("https://example.com", percentMessage));

    expect(percentUri).toBe("https://example.com/01/09506000134352/10/A%2FB-C/21/SER.1");
    expect(messageKey(run(Gs1.parseDigitalLink(percentUri)))).toBe(messageKey(percentMessage));
    expect(run(Gs1.formatDigitalLink("https://example.com/base/", ssccMessage))).toBe(
      `https://example.com/base/00/${sscc}/10/LOT1`,
    );
    expect(
      messageKey(run(Gs1.parseDigitalLink(`https://example.com/base/00/${sscc}/10/LOT1`))),
    ).toBe(messageKey(ssccMessage));
  });

  it("rejects malformed Digital Link URIs", () => {
    const missingPrimary = runError(Gs1.parseDigitalLink("https://example.com/10/ABC123"));
    const missingValue = runError(Gs1.parseDigitalLink("https://example.com/01"));

    const badPercent = runError(
      Gs1.parseDigitalLink("https://example.com/01/09506000134352/10/A%ZZ"),
    );

    const duplicate = runError(
      Gs1.parseDigitalLink("https://example.com/01/09506000134352?17=261231&17=261232"),
    );

    const missingPrimaryMessage = runError(
      Gs1.formatDigitalLink("https://example.com", message(element("10", "ABC123"))),
    );

    expect(Predicate.isTagged(missingPrimary, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(missingValue, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(badPercent, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(duplicate, "InvalidGs1DataError")).toBe(true);
    expect(Predicate.isTagged(missingPrimaryMessage, "InvalidGs1DataError")).toBe(true);
  });
});

describe("GS1 Code128 encoding", () => {
  it("encodes the element string as GS1-128 with start C and FNC1", () => {
    const encoded = run(
      Gs1.encodeCode128(
        message(element("01", "09506000134352"), element("10", "ABC123"), element("17", "261231")),
      ),
    );

    expect(encoded.symbology).toBe("code128");
    expect(Str.startsWith(encoded.bits, "1101001110011110101110")).toBe(true);
    expect(encoded.bits.length).toBeGreaterThan(22);
  });
});

describe("GS1 property invariants", () => {
  it("round-trips element strings", () => {
    runProperty(gs1MessageArbitrary, (value) =>
      Effect.gen(function* () {
        const formatted = yield* Gs1.formatElementString(value);
        const parsed = yield* Gs1.parseElementString(formatted);

        return messageKey(parsed) === messageKey(value);
      }),
    );
  });

  it("round-trips HRI", () => {
    runProperty(gs1MessageArbitrary, (value) =>
      Effect.gen(function* () {
        const parsed = yield* Gs1.parseHri(Gs1.formatHri(value));

        return messageKey(parsed) === messageKey(value);
      }),
    );
  });

  it("round-trips Digital Link URIs", () => {
    runProperty(gs1MessageArbitrary, (value) =>
      Effect.gen(function* () {
        const uri = yield* Gs1.formatDigitalLink("https://example.com", value);
        const parsed = yield* Gs1.parseDigitalLink(uri);

        return messageKey(parsed) === messageKey(value);
      }),
    );
  });
});
