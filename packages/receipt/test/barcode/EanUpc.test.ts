// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import assert from "node:assert/strict";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Ean8 from "../../src/barcode/Ean8.ts";
import * as Ean13 from "../../src/barcode/Ean13.ts";
import * as UpcA from "../../src/barcode/UpcA.ts";

const run = <A, E>(effect: Effect.Effect<A, E>): A => effect.pipe(Effect.runSync);

const runError = <A, E>(effect: Effect.Effect<A, E>): E => effect.pipe(Effect.flip, Effect.runSync);

const UPC_A_BINARY =
  "10100110010010011011110101000110110001010111101010100010010010001110100111010011101001110100101";

const UPC_E_BINARY = "101011001100100110011101011100101110110011001010101";

const EAN_13_BINARY =
  "10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101";

const EAN_8_BINARY = "1010001011010111101111010110111010101001110111001010001001011100101";

describe("UPC-A", () => {
  it("encodes normal text", () => {
    const encoded = run(UpcA.encode("123456789999"));

    expect(encoded.symbology).toBe("upca");
    expect(encoded.bits).toBe(UPC_A_BINARY);
    expect(encoded.text).toBe("123456789999");
    expect(encoded.guardIndices).toEqual([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
  });

  it("rejects invalid text", () => {
    expect(UpcA.isValid("12345")).toBe(false);
    expect(UpcA.isValid("12345678999a")).toBe(false);
    expect(runError(UpcA.encode("12345"))._tag).toBe("InvalidBarcodeDataError");
  });

  it("rejects a mismatched check digit", () => {
    expect(UpcA.isValid("123456789990")).toBe(false);

    const error = runError(UpcA.encode("123456789990"));

    assert(Predicate.isTagged(error, "InvalidCheckDigitError"));
    expect(error.expected).toBe("9");
    expect(error.actual).toBe("0");
  });

  it("auto includes the checksum if missing", () => {
    const encoded = run(UpcA.encode("12345678999"));

    expect(encoded.bits).toBe(UPC_A_BINARY);
    expect(encoded.text).toBe("123456789999");
  });

  it("works with the text option", () => {
    const encoded = run(UpcA.encode("12345678999", { text: "THISISTEXT" }));

    expect(encoded.text).toBe("THISISTEXT");
  });
});

describe("UPC-E", () => {
  it("encodes 8-digit codes", () => {
    const encoded = run(UpcA.encodeUpcE("01245714"));

    expect(encoded.symbology).toBe("upce");
    expect(encoded.bits).toBe(UPC_E_BINARY);
    expect(encoded.text).toBe("01245714");
  });

  it("encodes 6-digit codes by assuming a 0 number system", () => {
    const encoded = run(UpcA.encodeUpcE("124571"));

    expect(encoded.bits).toBe(UPC_E_BINARY);
    expect(encoded.text).toBe("01245714");
  });

  it("rejects invalid text and check digits", () => {
    expect(UpcA.isValidUpcE("01245715")).toBe(false);
    expect(UpcA.isValidUpcE("12345")).toBe(false);
    expect(UpcA.isValidUpcE("21245714")).toBe(false);

    const error = runError(UpcA.encodeUpcE("01245715"));

    assert(Predicate.isTagged(error, "InvalidCheckDigitError"));
    expect(error.expected).toBe("4");
    expect(error.actual).toBe("5");
  });

  it("works with the text option", () => {
    const encoded = run(UpcA.encodeUpcE("124571", { text: "SOMETEXT" }));

    expect(encoded.text).toBe("SOMETEXT");
  });
});

describe("EAN-13", () => {
  it("encodes normal text", () => {
    const encoded = run(Ean13.encode("5901234123457"));

    expect(Ean13.isValid("5901234123457")).toBe(true);
    expect(encoded.symbology).toBe("ean13");
    expect(encoded.bits).toBe(EAN_13_BINARY);
    expect(encoded.text).toBe("5901234123457");
    expect(encoded.guardIndices).toEqual([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
  });

  it("rejects invalid text", () => {
    expect(Ean13.isValid("12345")).toBe(false);
    expect(Ean13.isValid("5901234123456  ")).toBe(false);
    expect(Ean13.isValid("5901234123456")).toBe(false);
    expect(runError(Ean13.encode("12345"))._tag).toBe("InvalidBarcodeDataError");
  });

  it("rejects a mismatched check digit", () => {
    const error = runError(Ean13.encode("5901234123456"));

    assert(Predicate.isTagged(error, "InvalidCheckDigitError"));
    expect(error.expected).toBe("7");
    expect(error.actual).toBe("6");
  });

  it("auto includes the checksum if missing", () => {
    const encoded = run(Ean13.encode("590123412345"));

    expect(encoded.bits).toBe(EAN_13_BINARY);
    expect(encoded.text).toBe("5901234123457");
  });

  it("works with the text option", () => {
    const encoded = run(Ean13.encode("590123412345", { text: "THISISTEXT" }));

    expect(encoded.text).toBe("THISISTEXT");
  });
});

describe("EAN-8", () => {
  it("encodes normal text", () => {
    const encoded = run(Ean8.encode("96385074"));

    expect(Ean8.isValid("96385074")).toBe(true);
    expect(encoded.symbology).toBe("ean8");
    expect(encoded.bits).toBe(EAN_8_BINARY);
    expect(encoded.text).toBe("96385074");
    expect(encoded.guardIndices).toEqual([0, 1, 2, 31, 32, 33, 34, 35, 64, 65, 66]);
  });

  it("auto includes the checksum if missing", () => {
    const encoded = run(Ean8.encode("9638507"));

    expect(Ean8.isValid("9638507")).toBe(true);
    expect(encoded.text).toBe("96385074");
    expect(encoded.bits).toBe(EAN_8_BINARY);
  });

  it("rejects invalid text", () => {
    expect(Ean8.isValid("12345")).toBe(false);
    expect(Ean8.isValid("96385073")).toBe(false);
    expect(runError(Ean8.encode("12345"))._tag).toBe("InvalidBarcodeDataError");
  });

  it("rejects a mismatched check digit", () => {
    const error = runError(Ean8.encode("96385073"));

    assert(Predicate.isTagged(error, "InvalidCheckDigitError"));
    expect(error.expected).toBe("4");
    expect(error.actual).toBe("3");
  });

  it("works with the text option", () => {
    const encoded = run(Ean8.encode("96385074", { text: "THISISTEXT" }));

    expect(encoded.text).toBe("THISISTEXT");
  });
});
