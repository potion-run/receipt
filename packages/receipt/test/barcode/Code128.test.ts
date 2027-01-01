import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Effect from "effect/Effect";
import * as Code128 from "../../src/barcode/Code128.ts";

const run = (data: string, options?: Code128.Code128Options) =>
  Code128.encode(data, options).pipe(Effect.runSync);

const runError = (data: string, options?: Code128.Code128Options) =>
  Code128.encode(data, options).pipe(Effect.flip, Effect.runSync);

describe("CODE128", () => {
  it("encodes CODE128A", () => {
    const encoded = run(`ABC${String.fromCharCode(25)}`, { mode: "A" });

    expect(encoded.symbology).toBe("code128a");
    expect(encoded.bits).toBe(
      "1101000010010100011000100010110001000100011011011011110100011101101100011101011",
    );
  });

  it("encodes CODE128B", () => {
    const encoded = run("a@B=1", { mode: "B" });

    expect(encoded.symbology).toBe("code128b");
    expect(encoded.bits).toBe(
      "110100100001001011000011000110110100010110001110011001010011100110110111001001100011101011",
    );
  });

  it("encodes CODE128C", () => {
    const encoded = run("123456", { mode: "C" });

    expect(encoded.symbology).toBe("code128c");
    expect(encoded.bits).toBe(
      "11010011100101100111001000101100011100010110100011011101100011101011",
    );
  });

  it("encodes GS1-128/EAN-128", () => {
    const encoded = run("12345678", { mode: "C", ean128: true });

    expect(encoded.bits).toBe(
      "110100111001111010111010110011100100010110001110001011011000010100110010011101100011101011",
    );
  });

  it("removes unprintable characters from human-readable text", () => {
    const encoded = run("A\n\x00B \x04\x10\x1FC", { mode: "auto" });

    expect(encoded.text).toBe("AB C");
  });

  it("encodes CODE128 auto-switching vectors", () => {
    expect(run("12345Hejsan123456\tA").bits).toBe(
      "110100111001011001110010001011000101111011101101110010011000101000101100100001000011001010111100100100101100001100001010010111011110101100111001000101100011100010110111010111101000011010010100011000111011110101100011101011",
    );
    expect(run("Hi\n12345").bits).toBe(
      "110100100001100010100010000110100111010111101000011001010011100110101110111101110110111010111011000111001100101100011101011",
    );
    expect(run("HI\nHi").bits).toBe(
      "11010000100110001010001100010001010000110010110001010001011110111010000110100110110011001100011101011",
    );
    expect(
      run(
        `HI\n${String.fromCharCode(201)}Hi${String.fromCharCode(202)}123456${String.fromCharCode(207)}`,
      ).bits,
    ).toBe(
      "1101000010011000101000110001000101000011001010111100010110001010001011110111010000110100111101010001011101111010110011100100010110001110001011011110101110110011100101100011101011",
    );
    expect(run(`${String.fromCharCode(207)}42184020500`).bits).toBe(
      "110100111001111010111010110111000110011100101100010100011001001110110001011101110101111010011101100101011110001100011101011",
    );
    expect(run("Should\nshift").bits).toBe(
      "1101001000011011101000100110000101000111101010011110010110010100001000010011011110100010100001100101011110010010011000010100001101001011000010010011110100100011010001100011101011",
    );
    expect(run("\tHi\nHI").bits).toBe(
      "1101000010010000110100110001010001111010001010000110100100001100101100010100011000100010111101101101100011101011",
    );
  });

  it("rejects invalid text", () => {
    expect(Code128.isValid(`ABC${String.fromCharCode(500)}`)).toBe(false);
    expect(Code128.isValid("Abc", { mode: "A" })).toBe(false);
    expect(Code128.isValid("Abc\t123", { mode: "B" })).toBe(false);
    expect(Code128.isValid("1234ab56", { mode: "C" })).toBe(false);
    expect(Code128.isValid("12345", { mode: "C" })).toBe(false);
    expect(Code128.isValid("")).toBe(false);
    expect(runError("Abc", { mode: "A" })._tag).toBe("InvalidBarcodeDataError");
  });

  it("accepts valid text", () => {
    expect(Code128.isValid(`ABC${String.fromCharCode(207)}`)).toBe(true);
    expect(Code128.isValid("ABC\t\n123", { mode: "A" })).toBe(true);
    expect(Code128.isValid(`Abc123${String.fromCharCode(202)}`, { mode: "B" })).toBe(true);
    expect(Code128.isValid("123456", { mode: "C" })).toBe(true);
  });

  it("works with the text option", () => {
    const encoded = run("AB12", { text: "THISISTEXT" });

    expect(encoded.symbology).toBe("code128");
    expect(encoded.text).toBe("THISISTEXT");
  });
});
