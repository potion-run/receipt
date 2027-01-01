import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Str from "effect/String";
import * as Doc from "../../src/printer/Doc.ts";
import type { PrinterEncodeError } from "../../src/printer/Error.ts";
import * as EscPos from "../../src/printer/EscPos.ts";
import * as Profile from "../../src/printer/Profile.ts";
import * as StarPrnt from "../../src/printer/StarPrnt.ts";

const escposPrefix: ReadonlyArray<number> = [0x1b, 0x40, 0x1b, 0x74, 0x00];

const runError = <A>(effect: Effect.Effect<A, PrinterEncodeError>): PrinterEncodeError =>
  effect.pipe(Effect.flip, Effect.runSync);

const encode = (document: Doc.Doc, options?: EscPos.EncodeOptions): ReadonlyArray<number> =>
  EscPos.encode(document, options).pipe(Effect.runSync, Array.fromIterable);

const encodeError = (document: Doc.Doc, options?: EscPos.EncodeOptions): PrinterEncodeError =>
  runError(EscPos.encode(document, options));

const expected = (...tail: ReadonlyArray<number>): ReadonlyArray<number> => [
  ...escposPrefix,
  ...tail,
];

const ascii = (value: string): ReadonlyArray<number> =>
  Array.map(Array.fromIterable(value), (char) =>
    Option.getOrElse(Str.codePointAt(char, 0), () => 0),
  );

const containsSequence = (
  bytes: ReadonlyArray<number>,
  sequence: ReadonlyArray<number>,
): boolean => {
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

const withFeatures = (
  name: string,
  features: Partial<Readonly<Record<Profile.ProfileFeature, boolean>>>,
): Profile.Profile => ({
  ...Profile.defaultProfile,
  name,
  features: {
    ...Profile.defaultProfile.features,
    ...features,
  },
});

const withMediaWidth = (name: string, pixels: number): Profile.Profile => ({
  ...Profile.defaultProfile,
  name,
  media: {
    ...Profile.defaultProfile.media,
    width: { pixels },
  },
});

const rasterBlack: ReadonlyArray<number> = [0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x01, 0x00, 0x80];

const rasterWhite: ReadonlyArray<number> = [0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];

const rasterBoth: ReadonlyArray<number> = [
  0x1d, 0x76, 0x30, 0x00, 0x01, 0x00, 0x02, 0x00, 0xc0, 0x00,
];

const columnBlack: ReadonlyArray<number> = [
  0x1b, 0x33, 0x10, 0x1b, 0x2a, 0x21, 0x01, 0x00, 0x80, 0x00, 0x00, 0x0a, 0x1b, 0x32,
];

const columnWhite: ReadonlyArray<number> = [
  0x1b, 0x33, 0x10, 0x1b, 0x2a, 0x21, 0x01, 0x00, 0x00, 0x00, 0x00, 0x0a, 0x1b, 0x32,
];

const columnBoth: ReadonlyArray<number> = [
  0x1b, 0x33, 0x10, 0x1b, 0x2a, 0x21, 0x02, 0x00, 0x80, 0x00, 0x00, 0x80, 0x00, 0x00, 0x0a, 0x1b,
  0x32,
];

const graphicsBlack: ReadonlyArray<number> = [
  0x1d, 0x28, 0x4c, 0x0b, 0x00, 0x30, 0x70, 0x30, 0x01, 0x01, 0x31, 0x01, 0x00, 0x01, 0x00, 0x80,
  0x1d, 0x28, 0x4c, 0x02, 0x00, 0x30, 0x32,
];

const graphicsWhite: ReadonlyArray<number> = [
  0x1d, 0x28, 0x4c, 0x0b, 0x00, 0x30, 0x70, 0x30, 0x01, 0x01, 0x31, 0x01, 0x00, 0x01, 0x00, 0x00,
  0x1d, 0x28, 0x4c, 0x02, 0x00, 0x30, 0x32,
];

const graphicsBoth: ReadonlyArray<number> = [
  0x1d, 0x28, 0x4c, 0x0c, 0x00, 0x30, 0x70, 0x30, 0x01, 0x01, 0x31, 0x02, 0x00, 0x02, 0x00, 0xc0,
  0x00, 0x1d, 0x28, 0x4c, 0x02, 0x00, 0x30, 0x32,
];

const qrWith = (
  property: "size" | "errorCorrection" | "model",
  value: string | number,
): Doc.Doc => {
  const document = Doc.qrCode("1234", { size: 3, errorCorrection: "L", model: 2 });

  if (Predicate.isTagged(document, "QrCode")) {
    Reflect.set(document.options, property, value);
  }

  return document;
};

const ean13Data = ascii("4006381333931");

describe("python-escpos compatible images", () => {
  it("matches raster vectors for black, white and black-white images", () => {
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [1] }, { mode: "raster" })),
    ).toEqual(expected(...rasterBlack));
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [0] }, { mode: "raster" })),
    ).toEqual(expected(...rasterWhite));
    expect(
      encode(Doc.rasterImage({ width: 2, height: 2, pixels: [1, 1, 0, 0] }, { mode: "raster" })),
    ).toEqual(expected(...rasterBoth));
  });

  it("matches column vectors for black, white and black-white images", () => {
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [1] }, { mode: "column" })),
    ).toEqual(expected(...columnBlack));
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [0] }, { mode: "column" })),
    ).toEqual(expected(...columnWhite));
    expect(
      encode(Doc.rasterImage({ width: 2, height: 2, pixels: [1, 1, 0, 0] }, { mode: "column" })),
    ).toEqual(expected(...columnBoth));
  });

  it("matches graphics vectors for black, white and black-white images", () => {
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [1] }, { mode: "graphics" })),
    ).toEqual(expected(...graphicsBlack));
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [0] }, { mode: "graphics" })),
    ).toEqual(expected(...graphicsWhite));
    expect(
      encode(Doc.rasterImage({ width: 2, height: 2, pixels: [1, 1, 0, 0] }, { mode: "graphics" })),
    ).toEqual(expected(...graphicsBoth));
  });

  it("composites RGBA alpha over white", () => {
    const transparentPixels = [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0];

    expect(
      encode(
        Doc.rasterImage({ width: 2, height: 2, pixels: transparentPixels }, { mode: "raster" }),
      ),
    ).toEqual(expected(...rasterBoth));
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [0, 0, 0, 128] }, { mode: "raster" })),
    ).toEqual(expected(...rasterBlack));
    expect(
      encode(Doc.rasterImage({ width: 1, height: 1, pixels: [0, 0, 0, 127] }, { mode: "raster" })),
    ).toEqual(expected(...rasterWhite));
    expect(
      encode(
        Doc.rasterImage({ width: 1, height: 1, pixels: [255, 255, 255, 255] }, { mode: "raster" }),
      ),
    ).toEqual(expected(...rasterWhite));
  });

  it("fragments raster images at fragmentHeight boundaries", () => {
    const bytes = encode(
      Doc.rasterImage(
        { width: 2, height: 2, pixels: [1, 1, 0, 0] },
        { mode: "raster", fragmentHeight: 1 },
      ),
    );

    expect(bytes).toEqual(
      expected(
        0x1d,
        0x76,
        0x30,
        0x00,
        0x01,
        0x00,
        0x01,
        0x00,
        0xc0,
        0x1d,
        0x76,
        0x30,
        0x00,
        0x01,
        0x00,
        0x01,
        0x00,
        0x00,
      ),
    );
  });

  it("enforces profile maximum image width with custom Profile objects", () => {
    const profile = withMediaWidth("Width 384", 384);
    const tooWide = Doc.rasterImage({ width: 385, height: 1, pixels: Array.makeBy(385, () => 1) });
    const error = encodeError(tooWide, { profile });

    expect(error._tag).toBe("PrinterEncodeError");
    expect(error.reason).toContain("385");
    expect(error.reason).toContain("384");

    const fit = encode(
      Doc.rasterImage({ width: 384, height: 1, pixels: Array.makeBy(384, () => 0) }),
      { profile },
    );

    expect(fit).toEqual(
      expected(0x1d, 0x76, 0x30, 0x00, 0x30, 0x00, 0x01, 0x00, ...Array.makeBy(48, () => 0)),
    );
  });
});

describe("python-escpos compatible barcodes", () => {
  it("matches the EAN13 hardware packet sequence", () => {
    const bytes = encode(
      Doc.barcode("4006381333931", {
        symbology: "ean13",
        height: 64,
        width: 3,
        textPosition: "below",
        hriFont: "A",
      }),
    );

    const packet = [
      0x1d,
      0x68,
      0x40,
      0x1d,
      0x77,
      0x03,
      0x1d,
      0x66,
      0x00,
      0x1d,
      0x48,
      0x02,
      0x1d,
      0x6b,
      0x02,
      ...ean13Data,
      0x00,
    ];

    expect(containsSequence(bytes, packet)).toBe(true);
    expect(bytes).toEqual(expected(...packet));
  });

  it("encodes width, font and text position variants", () => {
    expect(
      encode(
        Doc.barcode("4006381333931", {
          symbology: "ean13",
          height: 80,
          width: 5,
          textPosition: "above",
          hriFont: "B",
        }),
      ),
    ).toEqual(
      expected(
        0x1d,
        0x68,
        0x50,
        0x1d,
        0x77,
        0x05,
        0x1d,
        0x66,
        0x01,
        0x1d,
        0x48,
        0x01,
        0x1d,
        0x6b,
        0x02,
        ...ean13Data,
        0x00,
      ),
    );

    expect(
      encode(
        Doc.barcode("4006381333931", {
          symbology: "ean13",
          height: 64,
          width: 4,
          textPosition: "both",
          hriFont: "A",
        }),
      ),
    ).toEqual(
      expected(
        0x1d,
        0x68,
        0x40,
        0x1d,
        0x77,
        0x04,
        0x1d,
        0x66,
        0x00,
        0x1d,
        0x48,
        0x03,
        0x1d,
        0x6b,
        0x02,
        ...ean13Data,
        0x00,
      ),
    );

    expect(
      encode(
        Doc.barcode("4006381333931", {
          symbology: "ean13",
          height: 64,
          width: 2,
          textPosition: "off",
          hriFont: "A",
        }),
      ),
    ).toEqual(
      expected(
        0x1d,
        0x68,
        0x40,
        0x1d,
        0x77,
        0x02,
        0x1d,
        0x66,
        0x00,
        0x1d,
        0x48,
        0x00,
        0x1d,
        0x6b,
        0x02,
        ...ean13Data,
        0x00,
      ),
    );
  });

  it("falls back to raster in auto mode when native barcode features are disabled", () => {
    const noBarcode = withFeatures("No Barcode", { barcodeA: false, barcodeB: false });

    const ean13 = encode(Doc.barcode("4006381333931", { symbology: "ean13", mode: "auto" }), {
      profile: noBarcode,
    });

    const code128 = encode(Doc.barcode("ABC-123", { symbology: "code128", mode: "auto" }), {
      profile: noBarcode,
    });

    const noA = withFeatures("No Barcode A", { barcodeA: false, barcodeB: true });
    const noB = withFeatures("No Barcode B", { barcodeA: true, barcodeB: false });

    const ean13NoA = encode(Doc.barcode("4006381333931", { symbology: "ean13", mode: "auto" }), {
      profile: noA,
    });

    const code128NoB = encode(Doc.barcode("ABC-123", { symbology: "code128", mode: "auto" }), {
      profile: noB,
    });

    const rasterHeader = [0x1d, 0x76, 0x30, 0x00];

    expect(containsSequence(ean13, rasterHeader)).toBe(true);
    expect(containsSequence(code128, rasterHeader)).toBe(true);
    expect(containsSequence(ean13NoA, rasterHeader)).toBe(true);
    expect(containsSequence(code128NoB, rasterHeader)).toBe(true);
  });

  it("rejects explicit native barcodes unsupported by the profile", () => {
    const noBarcode = withFeatures("No Barcode", { barcodeA: false, barcodeB: false });

    const error = encodeError(
      Doc.barcode("4006381333931", { symbology: "ean13", mode: "native" }),
      { profile: noBarcode },
    );

    expect(error._tag).toBe("PrinterEncodeError");
    expect(error.reason).toContain("No Barcode");
    expect(error.reason).toContain("ean13");
  });

  it("rejects invalid barcode data", () => {
    expect(encodeError(Doc.barcode("AA", { symbology: "ean13" })).reason).toContain("EAN-13");
    expect(encodeError(Doc.barcode("{D2354AA", { symbology: "code128" })).reason).toContain(
      "CODE128",
    );
  });
});

describe("python-escpos compatible native QR codes", () => {
  it("matches the default native QR packet sequence", () => {
    const bytes = encode(Doc.qrCode("1234", { size: 3, errorCorrection: "L", model: 2 }));

    expect(bytes).toEqual(
      expected(
        0x1d,
        0x28,
        0x6b,
        0x04,
        0x00,
        0x31,
        0x41,
        0x32,
        0x00,
        0x1d,
        0x28,
        0x6b,
        0x03,
        0x00,
        0x31,
        0x43,
        0x03,
        0x1d,
        0x28,
        0x6b,
        0x03,
        0x00,
        0x31,
        0x45,
        0x30,
        0x1d,
        0x28,
        0x6b,
        0x07,
        0x00,
        0x31,
        0x50,
        0x30,
        0x31,
        0x32,
        0x33,
        0x34,
        0x1d,
        0x28,
        0x6b,
        0x03,
        0x00,
        0x31,
        0x51,
        0x30,
      ),
    );
    expect(containsSequence(bytes, [0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00])).toBe(
      true,
    );
  });

  it("encodes error correction H, size 7 and model 1", () => {
    const highEc = encode(Doc.qrCode("1234", { size: 3, errorCorrection: "H", model: 2 }));

    expect(containsSequence(highEc, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x33])).toBe(true);

    const size7 = encode(Doc.qrCode("1234", { size: 7, errorCorrection: "L", model: 2 }));

    expect(containsSequence(size7, [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x07])).toBe(true);

    const model1 = encode(Doc.qrCode("1234", { size: 3, errorCorrection: "L", model: 1 }));

    expect(containsSequence(model1, [0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x31, 0x00])).toBe(
      true,
    );
  });

  it("encodes the micro QR model", () => {
    const micro = encode(Doc.qrCode("1234", { size: 3, errorCorrection: "L", model: "micro" }));

    expect(containsSequence(micro, [0x1d, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x33, 0x00])).toBe(
      true,
    );
  });

  it("rejects invalid error correction, size and model options", () => {
    expect(encodeError(qrWith("errorCorrection", "X")).reason).toContain("error correction");
    expect(
      encodeError(Doc.qrCode("1234", { size: 0, errorCorrection: "L", model: 2 })).reason,
    ).toContain("size");
    expect(encodeError(qrWith("model", 9)).reason).toContain("model");
  });

  it("rejects raster QR codes for non-model-2 values", () => {
    expect(
      encodeError(Doc.qrCode("1234", { size: 3, errorCorrection: "L", model: 1, mode: "raster" }))
        .reason,
    ).toContain("native");
    expect(
      encodeError(
        Doc.qrCode("1234", { size: 3, errorCorrection: "L", model: "micro", mode: "raster" }),
      ).reason,
    ).toContain("native");
  });
});

describe("python-escpos compatible cuts", () => {
  it("matches the no-feed cut sequence", () => {
    expect(encode(Doc.cut("full", { feed: false }))).toEqual(expected(0x1d, 0x56, 0x42, 0x00));
    expect(encode(Doc.cut("partial", { feed: false }))).toEqual(expected(0x1d, 0x56, 0x42, 0x00));
  });

  it("feeds six lines by default before cutting", () => {
    expect(encode(Doc.cut("full"))).toEqual(expected(0x1b, 0x64, 0x06, 0x1d, 0x56, 0x00));
    expect(encode(Doc.cut("partial"))).toEqual(expected(0x1b, 0x64, 0x06, 0x1d, 0x56, 0x01));
  });

  it("supports custom feed line counts", () => {
    expect(encode(Doc.cut("full", { feed: 3 }))).toEqual(
      expected(0x1b, 0x64, 0x03, 0x1d, 0x56, 0x00),
    );
    expect(encode(Doc.cut("partial", { feed: 2 }))).toEqual(
      expected(0x1b, 0x64, 0x02, 0x1d, 0x56, 0x01),
    );
  });

  it("falls back between full and partial cut per profile features", () => {
    const onlyFull = withFeatures("Only Full Cut", { paperFullCut: true, paperPartCut: false });

    const onlyPartial = withFeatures("Only Partial Cut", {
      paperFullCut: false,
      paperPartCut: true,
    });

    expect(encode(Doc.cut("partial"), { profile: onlyFull })).toEqual(
      expected(0x1b, 0x64, 0x06, 0x1d, 0x56, 0x00),
    );
    expect(encode(Doc.cut("full"), { profile: onlyPartial })).toEqual(
      expected(0x1b, 0x64, 0x06, 0x1d, 0x56, 0x01),
    );
    expect(encode(Doc.cut("full"), { profile: onlyFull })).toEqual(
      expected(0x1b, 0x64, 0x06, 0x1d, 0x56, 0x00),
    );
    expect(encode(Doc.cut("partial"), { profile: onlyPartial })).toEqual(
      expected(0x1b, 0x64, 0x06, 0x1d, 0x56, 0x01),
    );
  });

  it("fails when the profile supports no paper cutting", () => {
    const noCut = withFeatures("No Cut", { paperFullCut: false, paperPartCut: false });
    const error = encodeError(Doc.cut("full"), { profile: noCut });

    expect(error._tag).toBe("PrinterEncodeError");
    expect(error.reason).toContain("No Cut");
    expect(error.reason).toContain("paper cutting");
    expect(encode(Doc.cut("full", { feed: false }), { profile: noCut })).toEqual(
      expected(0x1d, 0x56, 0x42, 0x00),
    );
  });
});

describe("python-escpos compatible profile behavior", () => {
  it("reports feature support and falls back for custom profile columns", () => {
    expect(Profile.supports(Profile.defaultProfile, "barcodeB")).toBe(true);
    expect(Profile.supports(Profile.defaultProfile, "pulseBel")).toBe(false);
    expect(Profile.columnsFor(Profile.defaultProfile, "a")).toBeGreaterThan(5);
    expect(Profile.columnsFor(Profile.defaultProfile, "unknown")).toBe(42);

    const custom = withFeatures("Custom", { barcodeB: false });

    expect(Profile.supports(custom, "barcodeB")).toBe(false);
    expect(Profile.supports(custom, "barcodeA")).toBe(true);
    expect(Profile.columnsFor({ ...custom, fonts: { "0": { columns: 10 } } }, "unknown")).toBe(10);
  });
});

describe("python-escpos compatible extra coverage", () => {
  it("supports 8-dot column mode and multi-band column output", () => {
    const lowDensity = encode(
      Doc.rasterImage(
        { width: 1, height: 1, pixels: [1] },
        {
          mode: "column",
          highDensityVertical: false,
        },
      ),
    );

    expect(lowDensity).toEqual(
      expected(0x1b, 0x33, 0x10, 0x1b, 0x2a, 0x01, 0x01, 0x00, 0x80, 0x0a, 0x1b, 0x32),
    );

    const tall = encode(
      Doc.rasterImage(
        { width: 1, height: 25, pixels: Array.makeBy(25, () => 1) },
        {
          mode: "column",
        },
      ),
    );

    expect(containsSequence(tall, [0x1b, 0x2a, 0x21, 0x01, 0x00])).toBe(true);
    expect(containsSequence(tall, [0xff, 0xff, 0xff, 0x0a])).toBe(true);
    expect(containsSequence(tall, [0x80, 0x00, 0x00, 0x0a, 0x1b, 0x32])).toBe(true);
  });

  it("splits oversized graphics fragments to keep 16-bit lengths valid", () => {
    const bytes = encode(
      Doc.rasterImage(
        { width: 640, height: 850, pixels: Array.makeBy(640 * 850, () => 0) },
        { mode: "graphics" },
      ),
    );

    let commandCount = 0;

    for (let index = 0; index <= bytes.length - 3; index += 1) {
      if (bytes[index] === 0x1d && bytes[index + 1] === 0x28 && bytes[index + 2] === 0x4c) {
        commandCount += 1;
      }
    }

    expect(commandCount).toBeGreaterThanOrEqual(4);
  });

  it("keeps numeric zero feed distinct from no-feed cut", () => {
    expect(encode(Doc.cut("partial", { feed: 0 }))).toEqual(expected(0x1d, 0x56, 0x01));
  });

  it("applies barcode width to raster barcodes and strips CODE128 prefixes consistently", () => {
    const narrow = encode(
      Doc.barcode("ABC-123", { symbology: "code128", width: 2, mode: "raster" }),
    );

    const wide = encode(Doc.barcode("ABC-123", { symbology: "code128", width: 6, mode: "raster" }));

    expect(wide.length).toBeGreaterThan(narrow.length);

    const prefixed = encode(
      Doc.barcode("{BABC-123", { symbology: "code128", width: 2, mode: "raster" }),
    );

    expect(prefixed).toEqual(narrow);

    const starPlain = StarPrnt.encode(Doc.barcode("ABC-123", { symbology: "code128" })).pipe(
      Effect.runSync,
      Array.fromIterable,
    );

    const starPrefixed = StarPrnt.encode(Doc.barcode("{BABC-123", { symbology: "code128" })).pipe(
      Effect.runSync,
      Array.fromIterable,
    );

    expect(starPrefixed).toEqual(starPlain);
  });

  it.effect("validates starprnt profiles and preserves default no-feed cut", () =>
    Effect.gen(function* () {
      const error = yield* StarPrnt.encode(Doc.cut("full"), { profile: "does-not-exist" }).pipe(
        Effect.flip,
      );

      expect(error._tag).toBe("PrinterEncodeError");
      const starBytes = yield* StarPrnt.encode(Doc.cut("full"));

      expect(Array.fromIterable(starBytes)).toEqual([
        0x1b, 0x40, 0x18, 0x1b, 0x1d, 0x74, 0x01, 0x1b, 0x64, 0x00,
      ]);
    }),
  );
});
