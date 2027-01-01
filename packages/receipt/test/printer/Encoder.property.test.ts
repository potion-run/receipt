// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { describe, expect, it } from "vitest";
import * as Doc from "../../src/printer/Doc.ts";
import * as EncoderSupport from "../../src/printer/EncoderSupport.ts";
import type { PrinterEncodeError } from "../../src/printer/Error.ts";
import * as EscPos from "../../src/printer/EscPos.ts";
import * as Package from "../../src/printer/index.ts";
import * as StarPrnt from "../../src/printer/StarPrnt.ts";

const run = <A>(effect: Effect.Effect<A, PrinterEncodeError>): A => Effect.runSync(effect);

const runError = <A>(effect: Effect.Effect<A, PrinterEncodeError>): PrinterEncodeError =>
  effect.pipe(Effect.flip, Effect.runSync);

const equalBytes = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }

  return true;
};

const hasPrefix = (bytes: Uint8Array, prefix: ReadonlyArray<number>): boolean => {
  if (bytes.length < prefix.length) {
    return false;
  }

  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[index] !== prefix[index]) {
      return false;
    }
  }

  return true;
};

const containsSequence = (bytes: Uint8Array, sequence: ReadonlyArray<number>): boolean => {
  if (sequence.length === 0) {
    return true;
  }

  for (let start = 0; start <= bytes.length - sequence.length; start += 1) {
    let matched = true;

    for (let offset = 0; offset < sequence.length; offset += 1) {
      if (bytes[start + offset] !== sequence[offset]) {
        matched = false;
        break;
      }
    }

    if (matched) {
      return true;
    }
  }

  return false;
};

const textLines = (bytes: Uint8Array, prefixLength: number): ReadonlyArray<string> => {
  const lines: Array<string> = [];
  let current = "";
  let index = prefixLength;

  while (index < bytes.length) {
    const byte = bytes[index] ?? 0;

    if (byte === 0x0a && bytes[index + 1] === 0x0d) {
      lines.push(current);
      current = "";
      index += 2;
      continue;
    }

    current += String.fromCharCode(byte);
    index += 1;
  }

  lines.push(current);

  return lines;
};

const intArbitrary = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const textCharArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.schema(
  Schema.Literals(["A", "b", "C", "1", " ", "-", ".", ":"]),
);

const textArbitrary: Arbitrary.Arbitrary<string> = Arbitrary.map(
  Arbitrary.array(textCharArbitrary, { minLength: 0, maxLength: 24 }),
  (chars) => Array.join(chars, ""),
);

const alignmentArbitrary: Arbitrary.Arbitrary<Doc.Alignment> = Arbitrary.schema(
  Schema.Literals(["left", "center", "right"]),
);

const cutModeArbitrary: Arbitrary.Arbitrary<Doc.CutMode> = Arbitrary.schema(
  Schema.Literals(["full", "partial"]),
);

const textSizeArbitrary: Arbitrary.Arbitrary<Doc.TextSize> = Arbitrary.schema(
  Schema.Literals([1, 2]),
);

const barcodeDocArbitrary: Arbitrary.Arbitrary<Doc.Doc> = Arbitrary.flatMap(
  intArbitrary(0, 3),
  (choice) =>
    Arbitrary.map(Arbitrary.schema(Schema.Boolean), (showText) => {
      if (choice === 0) {
        return Doc.barcode("CODE-128", { symbology: "code128", height: 60, showText });
      }

      if (choice === 1) {
        return Doc.barcode("4006381333931", { symbology: "ean13", height: 48, showText });
      }

      if (choice === 2) {
        return Doc.barcode("96385074", { symbology: "ean8", height: 40, showText });
      }

      return Doc.barcode("036000291452", { symbology: "upca", height: 32, showText });
    }),
);

const qrDocArbitrary: Arbitrary.Arbitrary<Doc.Doc> = Arbitrary.map(intArbitrary(1, 8), (size) =>
  Doc.qrCode("https://example.com/r/123", { size, errorCorrection: "M" }),
);

const rasterDocArbitrary: Arbitrary.Arbitrary<Doc.Doc> = Arbitrary.map(
  Arbitrary.all([intArbitrary(1, 16), intArbitrary(1, 4)]),
  ([width, height]) => {
    const pixels: Array<number> = [];

    for (let index = 0; index < width * height; index += 1) {
      pixels.push(index % 2);
    }

    return Doc.rasterImage({ width, height, pixels });
  },
);

const columnDocArbitrary: Arbitrary.Arbitrary<Doc.Doc> = Arbitrary.map(
  intArbitrary(0, 2),
  (choice) => {
    if (choice === 0) {
      return Doc.keyValue("Total", "$12.00");
    }

    if (choice === 1) {
      return Doc.columns([
        { text: "Item", align: "left", width: 10 },
        { text: "Price", align: "right", width: 10 },
      ]);
    }

    return Doc.columns([
      { text: "Left", align: "left" },
      { text: "Center", align: "center" },
      { text: "Right", align: "right" },
    ]);
  },
);

const leafDocArbitrary: Arbitrary.Arbitrary<Doc.Doc> = Arbitrary.flatMap(
  intArbitrary(0, 13),
  (choice) => {
    switch (choice) {
      case 0:
        return Arbitrary.Constant(Doc.empty);
      case 1:
        return Arbitrary.map(textArbitrary, (value) => Doc.text(value));
      case 2:
        return Arbitrary.map(textArbitrary, (value) => Doc.line(value));
      case 3:
        return columnDocArbitrary;
      case 4: {
        const ruleChars = ["-", "=", "*"];

        return Arbitrary.map(intArbitrary(0, 2), (value) => Doc.rule(ruleChars[value] ?? "-"));
      }

      case 5:
        return Arbitrary.map(intArbitrary(0, 3), (lines) => Doc.feed(lines));
      case 6:
        return barcodeDocArbitrary;
      case 7:
        return qrDocArbitrary;
      case 8:
        return rasterDocArbitrary;
      case 9:
        return Arbitrary.map(cutModeArbitrary, (mode) => Doc.cut(mode));
      case 10:
        return Arbitrary.map(intArbitrary(0, 1), (pin) => Doc.openDrawer(pin === 0 ? 0 : 1));
      case 11:
        return Arbitrary.map(intArbitrary(0, 3), (count) => Doc.beep(count));
      case 12:
        return Arbitrary.flatMap(alignmentArbitrary, (align) =>
          Arbitrary.map(textArbitrary, (value) => Doc.align(Doc.line(value), align)),
        );
      default:
        return Arbitrary.flatMap(alignmentArbitrary, (align) =>
          Arbitrary.flatMap(textSizeArbitrary, (width) =>
            Arbitrary.flatMap(textSizeArbitrary, (height) =>
              Arbitrary.map(textArbitrary, (value) =>
                Doc.align(Doc.style(Doc.underline(Doc.line(value)), { width, height }), align),
              ),
            ),
          ),
        );
    }
  },
);

const validDocArbitrary: Arbitrary.Arbitrary<Doc.Doc> = Arbitrary.map(
  Arbitrary.array(leafDocArbitrary, { minLength: 1, maxLength: 4 }),
  (docs) => Doc.vsep(docs),
);

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 30,
      seed: "recipt-printer",
    }),
  );

  expect(result._tag).toBe("Passed");
};

describe("encoder property invariants", () => {
  it("encodes valid docs with protocol init bytes deterministically", () => {
    runProperty(validDocArbitrary, (doc) =>
      Effect.gen(function* () {
        const options: EscPos.EncodeOptions = { width: 42, codepage: "utf8" };
        const esc = yield* EscPos.encode(doc, options);
        const escAgain = yield* EscPos.encode(doc, options);
        const star = yield* StarPrnt.encode(doc, options);
        const starAgain = yield* StarPrnt.encode(doc, options);

        return (
          esc.length > 0 &&
          star.length > 0 &&
          hasPrefix(esc, [0x1b, 0x40]) &&
          hasPrefix(star, [0x1b, 0x40, 0x18]) &&
          equalBytes(esc, escAgain) &&
          equalBytes(star, starAgain)
        );
      }),
    );
  });

  it("exports both encoders from the package barrel", () => {
    expect(Package.EscPos.encode).toBe(EscPos.encode);
    expect(Package.StarPrnt.encode).toBe(StarPrnt.encode);
  });
});

describe("EscPos encoder", () => {
  it("initializes with ESC @ and selects supported codepages", () => {
    const cp437 = run(EscPos.encode(Doc.line("hello")));
    expect(Array.fromIterable(cp437.slice(0, 10))).toEqual([
      0x1b, 0x40, 0x1b, 0x74, 0x00, 0x68, 0x65, 0x6c, 0x6c, 0x6f,
    ]);

    const accented = run(EscPos.encode(Doc.line("héllo"), { codepage: "cp437" }));
    expect(Array.fromIterable(accented.slice(5, 11))).toEqual([0x68, 0x82, 0x6c, 0x6c, 0x6f, 0x0a]);

    const cp858 = run(EscPos.encode(Doc.line("€"), { codepage: "cp858" }));
    expect(Array.fromIterable(cp858.slice(0, 8))).toEqual([
      0x1b, 0x40, 0x1b, 0x74, 0x13, 0xd5, 0x0a, 0x0d,
    ]);

    const utf8 = run(EscPos.encode(Doc.line("é"), { codepage: "utf8" }));
    expect(Array.fromIterable(utf8)).toEqual([0x1b, 0x40, 0xc3, 0xa9, 0x0a, 0x0d]);
  });

  it("emits alignment and text style commands", () => {
    const document = Doc.center(
      Doc.bold(Doc.underline(Doc.style(Doc.line("Hi"), { invert: true, width: 2, height: 2 }))),
    );

    const bytes = run(EscPos.encode(document));

    expect(containsSequence(bytes, [0x1b, 0x61, 0x01])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x45, 0x01])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x2d, 0x01])).toBe(true);
    expect(containsSequence(bytes, [0x1d, 0x42, 0x01])).toBe(true);
    expect(containsSequence(bytes, [0x1d, 0x21, 0x11])).toBe(true);
    expect(containsSequence(bytes, [0x1d, 0x21, 0x00])).toBe(true);

    const wide = run(EscPos.encode(Doc.style(Doc.line("W"), { width: 2, height: 1 })));
    expect(containsSequence(wide, [0x1d, 0x21, 0x10])).toBe(true);

    const tall = run(EscPos.encode(Doc.style(Doc.line("T"), { width: 1, height: 2 })));
    expect(containsSequence(tall, [0x1d, 0x21, 0x01])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x45, 0x00])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x61, 0x00])).toBe(true);
  });

  it("wraps lines to the configured width", () => {
    const bytes = run(EscPos.encode(Doc.line("abcdefghij"), { width: 4 }));
    expect(textLines(bytes, 5)).toEqual(["abcd", "efgh", "ij", ""]);

    const words = run(EscPos.encode(Doc.line("one two three"), { width: 7 }));
    expect(textLines(words, 5)).toEqual(["one two", "three", ""]);
  });

  it("renders rules, feeds, cuts, drawer pulses and beeps", () => {
    const document = Doc.vsep([
      Doc.rule("="),
      Doc.feed(2),
      Doc.openDrawer(1),
      Doc.beep(2),
      Doc.cut("partial"),
    ]);

    const bytes = run(EscPos.encode(document, { width: 6 }));

    expect(containsSequence(bytes, [0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x3d, 0x0a, 0x0d])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x70, 0x01, 50, 250])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x42, 0x02, 0x02])).toBe(true);
    expect(containsSequence(bytes, [0x1d, 0x56, 0x01])).toBe(true);
  });

  it("encodes all supported barcode symbologies", () => {
    const code128 = run(EscPos.encode(Doc.barcode("ABC-123", { symbology: "code128" })));
    expect(containsSequence(code128, [0x1d, 0x6b, 0x49, 0x09, 0x7b, 0x42])).toBe(true);

    const ean13 = run(EscPos.encode(Doc.barcode("4006381333931", { symbology: "ean13" })));
    expect(containsSequence(ean13, [0x1d, 0x6b, 0x02])).toBe(true);

    const ean8 = run(EscPos.encode(Doc.barcode("96385074", { symbology: "ean8" })));
    expect(containsSequence(ean8, [0x1d, 0x6b, 0x03])).toBe(true);

    const upca = run(EscPos.encode(Doc.barcode("036000291452", { symbology: "upca" })));
    expect(containsSequence(upca, [0x1d, 0x6b, 0x00])).toBe(true);
  });

  it("encodes QR codes and raster images", () => {
    const qr = run(
      EscPos.encode(Doc.qrCode("https://example.com", { size: 4, errorCorrection: "H" })),
    );

    expect(containsSequence(qr, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x04])).toBe(true);
    expect(containsSequence(qr, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x33])).toBe(true);
    expect(containsSequence(qr, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30])).toBe(true);

    const raster = run(
      EscPos.encode(Doc.rasterImage({ width: 8, height: 1, pixels: [1, 0, 0, 0, 0, 0, 0, 0] })),
    );

    expect(containsSequence(raster, [0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x01, 0x00, 0x80])).toBe(
      true,
    );
  });

  it("rejects invalid barcode data, images and unsupported characters", () => {
    expect(runError(EscPos.encode(Doc.barcode("", { symbology: "code128" })))._tag).toBe(
      "PrinterEncodeError",
    );
    expect(runError(EscPos.encode(Doc.barcode("1234", { symbology: "ean13" }))).reason).toContain(
      "EAN-13",
    );
    expect(
      runError(EscPos.encode(Doc.barcode("1234567a", { symbology: "ean8" }))).reason,
    ).toContain("EAN-8");
    expect(runError(EscPos.encode(Doc.barcode("123", { symbology: "upca" }))).reason).toContain(
      "UPC-A",
    );
    expect(
      runError(EscPos.encode(Doc.rasterImage({ width: 2, height: 2, pixels: [0, 1] }))).reason,
    ).toContain("pixel count");
    expect(runError(EscPos.encode(Doc.line("☃"), { codepage: "cp437" })).reason).toContain(
      "not representable",
    );
  });

  it("rejects invalid GTIN check digits and invalid extended symbology data", () => {
    const ean13 = runError(EscPos.encode(Doc.barcode("5901234123456", { symbology: "ean13" })));
    expect(ean13._tag).toBe("PrinterEncodeError");
    expect(ean13.protocol).toBe("escpos");
    expect(ean13.reason).toContain("EAN-13");
    expect(ean13.reason).toContain("check digit");

    const ean8 = runError(EscPos.encode(Doc.barcode("96385073", { symbology: "ean8" })));
    expect(ean8._tag).toBe("PrinterEncodeError");
    expect(ean8.reason).toContain("EAN-8");
    expect(ean8.reason).toContain("check digit");

    const upca = runError(EscPos.encode(Doc.barcode("123456789990", { symbology: "upca" })));
    expect(upca._tag).toBe("PrinterEncodeError");
    expect(upca.reason).toContain("UPC-A");
    expect(upca.reason).toContain("check digit");

    const upce = runError(EscPos.encode(Doc.barcode("01245715", { symbology: "upce" })));
    expect(upce._tag).toBe("PrinterEncodeError");
    expect(upce.reason).toContain("UPC-E");

    const itf14 = runError(EscPos.encode(Doc.barcode("98765432109212", { symbology: "itf14" })));
    expect(itf14._tag).toBe("PrinterEncodeError");
    expect(itf14.reason).toContain("ITF-14");
    expect(itf14.reason).toContain("check digit");

    const code39 = runError(EscPos.encode(Doc.barcode("AB!12", { symbology: "code39" })));
    expect(code39._tag).toBe("PrinterEncodeError");
    expect(code39.reason).toContain("CODE39");
  });

  it("renders barcode and QR raster fallback images", () => {
    const ean13 = run(
      EscPos.encode(Doc.barcode("4006381333931", { symbology: "ean13", mode: "raster" })),
    );

    expect(containsSequence(ean13, [0x1d, 0x76, 0x30, 0x00])).toBe(true);

    const code39 = run(
      EscPos.encode(Doc.barcode("ABC-39", { symbology: "code39", mode: "raster" })),
    );

    expect(containsSequence(code39, [0x1d, 0x76, 0x30, 0x00])).toBe(true);

    const itf14 = run(
      EscPos.encode(Doc.barcode("98765432109213", { symbology: "itf14", mode: "raster" })),
    );

    expect(containsSequence(itf14, [0x1d, 0x76, 0x30, 0x00])).toBe(true);

    const upce = run(EscPos.encode(Doc.barcode("01245714", { symbology: "upce", mode: "raster" })));
    expect(containsSequence(upce, [0x1d, 0x76, 0x30, 0x00])).toBe(true);

    const qr = run(EscPos.encode(Doc.qrCode("https://example.com", { size: 4, mode: "raster" })));
    expect(containsSequence(qr, [0x1d, 0x76, 0x30, 0x00])).toBe(true);
  });
});

describe("StarPrnt encoder", () => {
  it("initializes with the StarPRNT init sequence and styles text", () => {
    const document = Doc.center(
      Doc.bold(Doc.underline(Doc.style(Doc.line("Hi"), { invert: true, width: 2, height: 2 }))),
    );

    const bytes = run(StarPrnt.encode(document));

    expect(hasPrefix(bytes, [0x1b, 0x40, 0x18])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x1d, 0x61, 0x01])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x45])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x46])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x2d, 0x01])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x34])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x35])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x69, 0x01, 0x01])).toBe(true);
  });

  it("selects codepages and wraps lines to the configured width", () => {
    const cp437 = run(StarPrnt.encode(Doc.line("héllo"), { codepage: "cp437" }));
    expect(Array.fromIterable(cp437.slice(0, 9))).toEqual([
      0x1b, 0x40, 0x18, 0x1b, 0x1d, 0x74, 0x01, 0x68, 0x82,
    ]);

    const cp858 = run(StarPrnt.encode(Doc.line("€"), { codepage: "cp858" }));
    expect(containsSequence(cp858, [0x1b, 0x1d, 0x74, 0x04, 0xd5])).toBe(true);

    const utf8 = run(StarPrnt.encode(Doc.line("é"), { codepage: "utf8" }));
    expect(Array.fromIterable(utf8)).toEqual([0x1b, 0x40, 0x18, 0xc3, 0xa9, 0x0a, 0x0d]);

    const wrapped = run(StarPrnt.encode(Doc.line("abcdefghij"), { width: 4 }));
    expect(textLines(wrapped, 7)).toEqual(["abcd", "efgh", "ij", ""]);
  });

  it("renders columns, barcodes, QR codes, raster images and hardware commands", () => {
    const columns = run(StarPrnt.encode(Doc.keyValue("Total", "$12.00"), { width: 20 }));
    const lines = textLines(columns, 7);
    expect(Str.startsWith(lines[0] ?? "", "Total")).toBe(true);
    expect(Str.endsWith(lines[0] ?? "", "$12.00")).toBe(true);
    expect(lines[0]?.length).toBe(20);

    const barcode = run(
      StarPrnt.encode(Doc.barcode("4006381333931", { symbology: "ean13", height: 50 })),
    );

    expect(containsSequence(barcode, [0x1b, 0x62, 0x03, 0x01, 0x02, 50])).toBe(true);

    const qr = run(
      StarPrnt.encode(Doc.qrCode("https://example.com", { size: 5, errorCorrection: "Q" })),
    );

    expect(containsSequence(qr, [0x1b, 0x1d, 0x79, 0x53, 0x30, 0x02])).toBe(true);
    expect(containsSequence(qr, [0x1b, 0x1d, 0x79, 0x53, 0x32, 0x05])).toBe(true);
    expect(containsSequence(qr, [0x1b, 0x1d, 0x79, 0x53, 0x31, 0x02])).toBe(true);
    expect(containsSequence(qr, [0x1b, 0x1d, 0x79, 0x50])).toBe(true);

    const raster = run(
      StarPrnt.encode(Doc.rasterImage({ width: 8, height: 1, pixels: [1, 1, 1, 1, 1, 1, 1, 1] })),
    );

    expect(containsSequence(raster, [0x1b, 0x58, 0x08, 0x00, 0x80])).toBe(true);

    const hardware = Doc.vsep([
      Doc.rule("-"),
      Doc.feed(1),
      Doc.openDrawer(1),
      Doc.beep(2),
      Doc.cut("full"),
    ]);

    const bytes = run(StarPrnt.encode(hardware, { width: 4 }));

    expect(containsSequence(bytes, [0x1b, 0x07, 20, 20, 0x1a])).toBe(true);
    expect(containsSequence(bytes, [0x07, 0x07])).toBe(true);
    expect(containsSequence(bytes, [0x1b, 0x64, 0x00])).toBe(true);
  });

  it("rejects invalid barcode data and images with typed encode errors", () => {
    const invalidBarcode = runError(
      StarPrnt.encode(Doc.barcode("not-digits", { symbology: "ean13" })),
    );

    expect(invalidBarcode._tag).toBe("PrinterEncodeError");
    expect(invalidBarcode.protocol).toBe("starprnt");
    expect(invalidBarcode.reason).toContain("EAN-13");

    const invalidCheckDigit = runError(
      StarPrnt.encode(Doc.barcode("96385073", { symbology: "ean8" })),
    );

    expect(invalidCheckDigit._tag).toBe("PrinterEncodeError");
    expect(invalidCheckDigit.reason).toContain("EAN-8");
    expect(invalidCheckDigit.reason).toContain("check digit");

    const invalidImage = runError(
      StarPrnt.encode(Doc.rasterImage({ width: 0, height: 1, pixels: [] })),
    );

    expect(invalidImage._tag).toBe("PrinterEncodeError");
    expect(invalidImage.protocol).toBe("starprnt");
  });

  it("renders barcode and QR raster fallback images", () => {
    const barcode = run(
      StarPrnt.encode(Doc.barcode("4006381333931", { symbology: "ean13", mode: "raster" })),
    );

    expect(containsSequence(barcode, [0x1b, 0x58])).toBe(true);
    expect(containsSequence(barcode, [0x1b, 0x7a, 0x01])).toBe(true);

    const code39 = run(
      StarPrnt.encode(Doc.barcode("ABC-39", { symbology: "code39", mode: "raster" })),
    );

    expect(containsSequence(code39, [0x1b, 0x58])).toBe(true);

    const qr = run(StarPrnt.encode(Doc.qrCode("https://example.com", { size: 4, mode: "raster" })));

    expect(containsSequence(qr, [0x1b, 0x58])).toBe(true);
    expect(containsSequence(qr, [0x1b, 0x7a, 0x01])).toBe(true);
  });

  it("keeps shared encoding helpers consistent", () => {
    expect(EncoderSupport.encodeUtf8("é")).toEqual([0xc3, 0xa9]);
    expect(EncoderSupport.asciiBytes("AB")).toEqual([65, 66]);
  });
});
