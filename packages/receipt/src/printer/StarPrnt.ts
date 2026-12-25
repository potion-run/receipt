import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Doc from "./Doc.ts";
import * as Support from "./EncoderSupport.ts";
import type { EncodeOptions } from "./EncoderSupport.ts";
import type { PrinterEncodeError } from "./Error.ts";

export type { EncodeOptions };

const init: ReadonlyArray<number> = [0x1b, 0x40, 0x18];

const newline: ReadonlyArray<number> = [0x0a, 0x0d];

const alignmentBytes = (align: Doc.Alignment): ReadonlyArray<number> => {
  const value = Match.value(align).pipe(
    Match.when("left", () => 0x00),
    Match.when("center", () => 0x01),
    Match.when("right", () => 0x02),
    Match.exhaustive,
  );

  return [0x1b, 0x1d, 0x61, value];
};

const barcodeId = (symbology: Doc.BarcodeSymbology): Option.Option<number> => {
  switch (symbology) {
    case "upca":
      return Option.some(0x01);
    case "ean8":
      return Option.some(0x02);
    case "ean13":
      return Option.some(0x03);
    case "code128":
      return Option.some(0x06);
    default:
      return Option.none();
  }
};

const barcodeBytes = (
  data: string,
  options: Doc.BarcodeOptions,
): Support.Result<ReadonlyArray<number>> => {
  if (options.mode === "raster") {
    const image = Support.barcodeRasterImage("starprnt", data, options);

    if (!image.ok) {
      return image;
    }

    return rasterBytes(image.value);
  }

  const validated = Support.validateBarcodeData("starprnt", data, options.symbology);

  if (!validated.ok) {
    return validated;
  }

  const height = Support.resolveBarcodeHeight("starprnt", options);

  if (!height.ok) {
    return height;
  }

  const id = barcodeId(options.symbology);

  if (Option.isNone(id)) {
    return Support.fail("starprnt", "Unsupported barcode symbology");
  }

  const idValue = id.value;
  const showText = options.showText ?? false;
  const bytes: Array<number> = [0x1b, 0x62, idValue, showText ? 0x02 : 0x01, 0x02, height.value];

  for (const byte of Support.asciiBytes(data)) {
    bytes.push(byte);
  }

  bytes.push(0x1e);

  return Support.ok(bytes);
};

const errorCorrectionByte = (value: "L" | "M" | "Q" | "H"): number => {
  switch (value) {
    case "L":
      return 0x00;
    case "M":
      return 0x01;
    case "Q":
      return 0x02;
    case "H":
      return 0x03;
  }
};

const qrBytes = (
  data: string,
  options: Doc.QrCodeOptions,
): Support.Result<ReadonlyArray<number>> => {
  if (options.mode === "raster") {
    const image = Support.qrCodeRasterImage("starprnt", data, options);

    if (!image.ok) {
      return image;
    }

    return rasterBytes(image.value);
  }

  const request = Support.resolveQrRequest("starprnt", data, options);

  if (!request.ok) {
    return request;
  }

  const length = request.value.bytes.length;

  const bytes: Array<number> = [
    0x1b,
    0x1d,
    0x79,
    0x53,
    0x30,
    0x02,
    0x1b,
    0x1d,
    0x79,
    0x53,
    0x32,
    request.value.size,
    0x1b,
    0x1d,
    0x79,
    0x53,
    0x31,
    errorCorrectionByte(request.value.errorCorrection),
    0x1b,
    0x1d,
    0x79,
    0x44,
    0x31,
    0x00,
    length & 0xff,
    (length >> 8) & 0xff,
  ];

  for (const byte of request.value.bytes) {
    bytes.push(byte);
  }

  bytes.push(0x1b, 0x1d, 0x79, 0x50);

  return Support.ok(bytes);
};

const columnByte = (image: Support.ValidatedImage, x: number, yStart: number): number => {
  let value = 0;

  for (let bit = 0; bit < 8; bit += 1) {
    const y = yStart + bit;

    if (y < image.height && Support.isBlackDot(image, x, y)) {
      value |= 1 << (7 - bit);
    }
  }

  return value;
};

const rasterBytes = (image: Doc.RasterImageData): Support.Result<ReadonlyArray<number>> => {
  const validated = Support.validateRasterImage("starprnt", image);

  if (!validated.ok) {
    return validated;
  }

  const parsed = validated.value;

  if (parsed.width > 65535) {
    return Support.fail("starprnt", "Raster image is too wide");
  }

  const bytes: Array<number> = [0x1b, 0x30];

  for (let yBase = 0; yBase < parsed.height; yBase += 24) {
    bytes.push(0x1b, 0x58, parsed.width & 0xff, (parsed.width >> 8) & 0xff);

    for (let x = 0; x < parsed.width; x += 1) {
      bytes.push(
        columnByte(parsed, x, yBase),
        columnByte(parsed, x, yBase + 8),
        columnByte(parsed, x, yBase + 16),
      );
    }

    bytes.push(0x0a, 0x0d);
  }

  bytes.push(0x1b, 0x7a, 0x01);

  return Support.ok(bytes);
};

const starprnt: Support.ProtocolEncoder = {
  protocol: "starprnt",
  defaultWidth: 48,
  newline,
  init,
  alignment: alignmentBytes,
  bold: (enabled) => [0x1b, enabled ? 0x45 : 0x46],
  underline: (enabled) => [0x1b, 0x2d, enabled ? 0x01 : 0x00],
  invert: (enabled) => [0x1b, enabled ? 0x34 : 0x35],
  size: (width, height) => [0x1b, 0x69, height - 1, width - 1],
  codepage: (codepage) => {
    switch (codepage) {
      case "cp437":
        return [0x1b, 0x1d, 0x74, 0x01];
      case "cp858":
        return [0x1b, 0x1d, 0x74, 0x04];
      case "utf8":
        return [];
      default:
        return [];
    }
  },
  barcode: barcodeBytes,
  qrCode: qrBytes,
  rasterImage: rasterBytes,
  cut: (mode) => [0x1b, 0x64, mode === "partial" ? 0x01 : 0x00],
  cashDrawerPulse: (pin) => [0x1b, 0x07, 20, 20, pin === 0 ? 0x07 : 0x1a],
  beep: (count) => {
    const resolved = Support.resolveBeepCount("starprnt", count);

    if (!resolved.ok) {
      return resolved;
    }

    const bytes: Array<number> = [];

    for (let index = 0; index < resolved.value; index += 1) {
      bytes.push(0x07);
    }

    return Support.ok(bytes);
  },
};

export const encode = (
  doc: Doc.Doc,
  options?: EncodeOptions,
): Effect.Effect<Uint8Array, PrinterEncodeError> =>
  Effect.suspend(() => {
    const encoded = Support.encodeDocument(starprnt, doc, options);

    if (!encoded.ok) {
      return Effect.fail(encoded.error);
    }

    return Effect.succeed(encoded.value);
  });
