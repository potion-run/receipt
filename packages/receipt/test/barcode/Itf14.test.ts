// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import assert from "node:assert/strict";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Itf14 from "../../src/barcode/Itf14.ts";

const run = (data: string, options?: Itf14.Itf14Options) =>
  Itf14.encode(data, options).pipe(Effect.runSync);

const runError = (data: string, options?: Itf14.Itf14Options) =>
  Itf14.encode(data, options).pipe(Effect.flip, Effect.runSync);

const ITF_14_BINARY =
  "101010001110101110001010100010001110111011101011100010100011101110001010100011101010001000111010111000101110100011100010001010111011101";

describe("ITF-14", () => {
  it("encodes normal text", () => {
    const encoded = run("98765432109213");

    expect(encoded.symbology).toBe("itf14");
    expect(encoded.bits).toBe(ITF_14_BINARY);
    expect(encoded.text).toBe("98765432109213");
  });

  it("adds the checksum if needed", () => {
    const encoded = run("9876543210921");

    expect(encoded.bits).toBe(ITF_14_BINARY);
    expect(encoded.text).toBe("98765432109213");
  });

  it("rejects invalid text and check digits", () => {
    expect(Itf14.isValid("987654321092")).toBe(false);
    expect(Itf14.isValid("98765432109212")).toBe(false);
    expect(Itf14.isValid("9876543210921a")).toBe(false);
    expect(Itf14.isValid("98765432109213")).toBe(true);
    expect(Itf14.isValid("9876543210921")).toBe(true);
    expect(runError("987654321092")._tag).toBe("InvalidBarcodeDataError");

    const error = runError("98765432109212");

    assert(Predicate.isTagged(error, "InvalidCheckDigitError"));
    expect(error.expected).toBe("3");
    expect(error.actual).toBe("2");
  });

  it("accepts zero check-digit edge cases", () => {
    expect(Itf14.isValid("00847280031740")).toBe(true);
    expect(Itf14.isValid("00847280031900")).toBe(true);
    expect(Itf14.isValid("00847280032020")).toBe(true);
    expect(Itf14.isValid("00847280031870")).toBe(true);
    expect(Itf14.isValid("00847280031450")).toBe(true);
    expect(Itf14.isValid("00847280031320")).toBe(true);
  });

  it("works with the text option", () => {
    const encoded = run("00847280031450", { text: "THISISTEXT" });

    expect(encoded.text).toBe("THISISTEXT");
  });
});
