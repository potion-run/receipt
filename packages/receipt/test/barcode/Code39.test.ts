import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Effect from "effect/Effect";
import * as Code39 from "../../src/barcode/Code39.ts";

const run = (data: string, options?: Code39.Code39Options) =>
  Code39.encode(data, options).pipe(Effect.runSync);

const runError = (data: string, options?: Code39.Code39Options) =>
  Code39.encode(data, options).pipe(Effect.flip, Effect.runSync);

describe("CODE39", () => {
  it("encodes normal text", () => {
    const encoded = run("AB12");

    expect(encoded.symbology).toBe("code39");
    expect(encoded.bits).toBe(
      "100010111011101011101010001011101011101000101110111010001010111010111000101011101000101110111010",
    );
    expect(encoded.text).toBe("AB12");
  });

  it("rejects invalid text", () => {
    expect(Code39.isValid("AB!12")).toBe(false);
    expect(Code39.isValid("")).toBe(false);
    expect(runError("AB!12")._tag).toBe("InvalidBarcodeDataError");
  });

  it("normalizes lowercase to uppercase", () => {
    const encoded = run("abc123ABC");

    expect(encoded.text).toBe("ABC123ABC");
    expect(encoded.bits).toBe(run("ABC123ABC").bits);
  });

  it("calculates mod-43 checksums", () => {
    const encoded = run("ABCDEFG", { mod43: true });

    expect(Code39.computeCode39Mod43("ABCDEFG")).toBe(5);
    expect(encoded.text).toBe("ABCDEFG5");
    expect(encoded.bits).toBe(
      "1000101110111010111010100010111010111010001011101110111010001010101011100010111011101011100010101011101110001010101010001110111011101000111010101000101110111010",
    );
  });

  it("works with the text option", () => {
    const encoded = run("AB12", { text: "THISISTEXT" });

    expect(encoded.text).toBe("THISISTEXT");
  });
});
