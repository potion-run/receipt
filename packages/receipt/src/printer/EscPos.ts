import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type * as Doc from "./Doc.ts";
import * as Support from "./EncoderSupport.ts";
import type { EncodeOptions } from "./EncoderSupport.ts";
import type { PrinterEncodeError } from "./Error.ts";

export type { EncodeOptions };

const init: ReadonlyArray<number> = [0x1b, 0x40];

const newline: ReadonlyArray<number> = [0x0a, 0x0d];

const alignmentBytes = (align: Doc.Alignment): ReadonlyArray<number> => {
  const value = Match.value(align).pipe(
    Match.when("left", () => 0x00),
    Match.when("center", () => 0x01),
    Match.when("right", () => 0x02),
    Match.exhaustive,
  );

  return [0x1b, 0x61, value];
};

const barcodeId = (symbology: Doc.BarcodeSymbology): Option.Option<number> => {
  switch (symbology) {
    case "upca":
      return Option.some(0x00);
    case "ean13":
      return Option.some(0x02);
    case "ean8":
      return Option.some(0x03);
    case "code128":
      return Option.some(0x49);
    default:
      return Option.none();
  }
};

const barcodeBytes = (
  data: string,
  options: Doc.BarcodeOptions,
): Support.Result<ReadonlyArray<number>> => {
  if (options.mode === "raster") {
    const image = Support.barcodeRasterImage("escpos", data, options);

    if (!image.ok) {
      return image;
    }

    return rasterBytes(image.value);
  }

  const validated = Support.validateBarcodeData("escpos", data, options.symbology);

  if (!validated.ok) {
    return validated;
  }

  const height = Support.resolveBarcodeHeight("escpos", options);

  if (!height.ok) {
    return height;
  }

  const id = barcodeId(options.symbology);

  if (Option.isNone(id)) {
    return Support.fail("escpos", "Unsupported barcode symbology");
  }

  const idValue = id.value;
  const showText = options.showText ?? false;

  const bytes: Array<number> = [
    0x1d,
    0x68,
    height.value,
    0x1d,
    0x77,
    0x03,
    0x1d,
    0x48,
    showText ? 0x02 : 0x00,
  ];

  if (options.symbology === "code128") {
    const normalized = Str.startsWith(data, "{") ? data : `{B${data}`;
    const payload = Support.asciiBytes(normalized);

    bytes.push(0x1d, 0x6b, idValue, payload.length);

    for (const byte of payload) {
      bytes.push(byte);
    }

    return Support.ok(bytes);
  }

  bytes.push(0x1d, 0x6b, idValue);

  for (const byte of Support.asciiBytes(data)) {
    bytes.push(byte);
  }

  bytes.push(0x00);

  return Support.ok(bytes);
};

const errorCorrectionByte = (value: "L" | "M" | "Q" | "H"): number => {
  switch (value) {
    case "L":
      return 0x30;
    case "M":
      return 0x31;
    case "Q":
      return 0x32;
    case "H":
      return 0x33;
  }
};

const qrBytes = (
  data: string,
  options: Doc.QrCodeOptions,
): Support.Result<ReadonlyArray<number>> => {
  if (options.mode === "raster") {
    const image = Support.qrCodeRasterImage("escpos", data, options);

    if (!image.ok) {
      return image;
    }

    return rasterBytes(image.value);
  }

  const request = Support.resolveQrRequest("escpos", data, options);

  if (!request.ok) {
    return request;
  }

  const errorCorrection = errorCorrectionByte(request.value.errorCorrection);

  const bytes: Array<number> = [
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
    request.value.size,
    0x1d,
    0x28,
    0x6b,
    0x03,
    0x00,
    0x31,
    0x45,
    errorCorrection,
  ];

  const length = request.value.bytes.length + 3;

  bytes.push(0x1d, 0x28, 0x6b, length & 0xff, (length >> 8) & 0xff, 0x31, 0x50, 0x30);

  for (const byte of request.value.bytes) {
    bytes.push(byte);
  }

  bytes.push(0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);

  return Support.ok(bytes);
};

const rasterBytes = (image: Doc.RasterImageData): Support.Result<ReadonlyArray<number>> => {
  const validated = Support.validateRasterImage("escpos", image);

  if (!validated.ok) {
    return validated;
  }

  const parsed = validated.value;
  const widthBytes = Math.ceil(parsed.width / 8);

  if (widthBytes > 65535) {
    return Support.fail("escpos", "Raster image is too wide");
  }

  const bytes: Array<number> = [
    0x1d,
    0x76,
    0x30,
    0x00,
    widthBytes & 0xff,
    (widthBytes >> 8) & 0xff,
    parsed.height & 0xff,
    (parsed.height >> 8) & 0xff,
  ];

  for (let y = 0; y < parsed.height; y += 1) {
    for (let byteIndex = 0; byteIndex < widthBytes; byteIndex += 1) {
      let value = 0;

      for (let bit = 0; bit < 8; bit += 1) {
        const x = byteIndex * 8 + bit;

        if (x < parsed.width && Support.isBlackDot(parsed, x, y)) {
          value |= 1 << (7 - bit);
        }
      }

      bytes.push(value);
    }
  }

  return Support.ok(bytes);
};

const escpos: Support.ProtocolEncoder = {
  protocol: "escpos",
  defaultWidth: 42,
  newline,
  init,
  alignment: alignmentBytes,
  bold: (enabled) => [0x1b, 0x45, enabled ? 0x01 : 0x00],
  underline: (enabled) => [0x1b, 0x2d, enabled ? 0x01 : 0x00],
  invert: (enabled) => [0x1d, 0x42, enabled ? 0x01 : 0x00],
  size: (width, height) => [0x1d, 0x21, ((height - 1) << 4) | (width - 1)],
  codepage: (codepage) => {
    switch (codepage) {
      case "cp437":
        return [0x1b, 0x74, 0x00];
      case "cp858":
        return [0x1b, 0x74, 0x13];
      case "utf8":
        return [];
      default:
        return [];
    }
  },
  barcode: barcodeBytes,
  qrCode: qrBytes,
  rasterImage: rasterBytes,
  cut: (mode) => [0x1d, 0x56, mode === "partial" ? 0x01 : 0x00],
  cashDrawerPulse: (pin) => [0x1b, 0x70, pin, 50, 250],
  beep: (count) => {
    const resolved = Support.resolveBeepCount("escpos", count);

    if (!resolved.ok) {
      return resolved;
    }

    if (resolved.value === 0) {
      return Support.ok([]);
    }

    return Support.ok([0x1b, 0x42, resolved.value, 0x02]);
  },
};

export const encode = (
  doc: Doc.Doc,
  options?: EncodeOptions,
): Effect.Effect<Uint8Array, PrinterEncodeError> =>
  Effect.suspend(() => {
    const encoded = Support.encodeDocument(escpos, doc, options);

    if (!encoded.ok) {
      return Effect.fail(encoded.error);
    }

    return Effect.succeed(encoded.value);
  });
