import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type * as Doc from "./Doc.ts";
import * as Support from "./EncoderSupport.ts";
import type { EncodeOptions } from "./EncoderSupport.ts";
import type { PrinterEncodeError } from "./Error.ts";
import * as Profile from "./Profile.ts";

export type { EncodeOptions };

const init: ReadonlyArray<number> = [0x1b, 0x40];

const newline: ReadonlyArray<number> = [0x0a, 0x0d];

const defaultFragmentHeight = 960;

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

const supportsNativeBarcode = (
  profile: Option.Option<Profile.Profile>,
  symbology: Doc.BarcodeSymbology,
): boolean => {
  if (Option.isNone(profile)) {
    return true;
  }

  const active = profile.value;

  return symbology === "code128"
    ? Profile.supports(active, "barcodeB")
    : Profile.supports(active, "barcodeA");
};

const resolveBarcodeMode = (
  options: Doc.BarcodeOptions,
  profile: Option.Option<Profile.Profile>,
  id: Option.Option<number>,
): "native" | "raster" => {
  if (options.mode === "raster") {
    return "raster";
  }

  if (options.mode === "native") {
    return "native";
  }

  const nativeAvailable = Option.isSome(id) && supportsNativeBarcode(profile, options.symbology);

  if (options.mode === "auto") {
    return nativeAvailable ? "native" : "raster";
  }

  if (Option.isNone(profile)) {
    return "native";
  }

  return nativeAvailable ? "native" : "raster";
};

const imageFeature = (mode: Doc.ImageMode): "bitImageRaster" | "bitImageColumn" | "graphics" => {
  switch (mode) {
    case "raster":
      return "bitImageRaster";
    case "column":
      return "bitImageColumn";
    case "graphics":
      return "graphics";
  }
};

const resolveImageMode = (
  profile: Option.Option<Profile.Profile>,
  options?: Doc.RasterImageOptions,
): Support.Result<Doc.ImageMode> => {
  if (options?.mode !== undefined) {
    const mode = options.mode;

    if (Option.isSome(profile) && !Profile.supports(profile.value, imageFeature(mode))) {
      return Support.fail(
        "escpos",
        `Printer profile "${profile.value.name}" does not support image mode "${mode}"`,
      );
    }

    return Support.ok(mode);
  }

  if (Option.isNone(profile)) {
    return Support.ok("raster");
  }

  const active = profile.value;
  const modes: ReadonlyArray<Doc.ImageMode> = ["raster", "column", "graphics"];
  const supported = Array.findFirst(modes, (mode) => Profile.supports(active, imageFeature(mode)));

  if (Option.isNone(supported)) {
    return Support.fail(
      "escpos",
      `Printer profile "${active.name}" does not support image printing`,
    );
  }

  return Support.ok(supported.value);
};

const resolveFragmentHeight = (options?: Doc.RasterImageOptions): Support.Result<number> => {
  const height = options?.fragmentHeight ?? defaultFragmentHeight;

  if (!Number.isInteger(height) || height < 1 || height > 65535) {
    return Support.fail("escpos", "Image fragment height must be an integer between 1 and 65535");
  }

  return Support.ok(height);
};

const packRasterRows = (
  image: Support.ValidatedImage,
  yStart: number,
  height: number,
): Array<number> => {
  const widthBytes = Math.ceil(image.width / 8);
  const bytes: Array<number> = [];

  for (let offset = 0; offset < height; offset += 1) {
    const y = yStart + offset;

    for (let byteIndex = 0; byteIndex < widthBytes; byteIndex += 1) {
      let value = 0;

      for (let bit = 0; bit < 8; bit += 1) {
        const x = byteIndex * 8 + bit;

        if (x < image.width && Support.isBlackDot(image, x, y)) {
          value |= 1 << (7 - bit);
        }
      }

      bytes.push(value);
    }
  }

  return bytes;
};

const rasterFragment = (
  image: Support.ValidatedImage,
  yStart: number,
  height: number,
  highDensityHorizontal: boolean,
  highDensityVertical: boolean,
): Support.Result<ReadonlyArray<number>> => {
  const widthBytes = Math.ceil(image.width / 8);

  if (widthBytes > 65535) {
    return Support.fail("escpos", "Raster image is too wide");
  }

  const densityByte = (highDensityHorizontal ? 0 : 1) + (highDensityVertical ? 0 : 2);

  return Support.ok([
    0x1d,
    0x76,
    0x30,
    densityByte,
    widthBytes & 0xff,
    (widthBytes >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
    ...packRasterRows(image, yStart, height),
  ]);
};

const columnFragment = (
  image: Support.ValidatedImage,
  yStart: number,
  height: number,
  highDensityHorizontal: boolean,
  highDensityVertical: boolean,
): Support.Result<ReadonlyArray<number>> => {
  if (image.width > 65535) {
    return Support.fail("escpos", "Column image is too wide");
  }

  const densityByte = (highDensityHorizontal ? 1 : 0) + (highDensityVertical ? 32 : 0);
  const lineHeight = highDensityVertical ? 24 : 8;
  const bytesPerColumn = lineHeight / 8;
  const bytes: Array<number> = [0x1b, 0x33, 0x10];

  for (let band = 0; band < height; band += lineHeight) {
    const bandHeight = Math.min(lineHeight, height - band);
    const bandStart = yStart + band;

    bytes.push(0x1b, 0x2a, densityByte, image.width & 0xff, (image.width >> 8) & 0xff);

    for (let x = 0; x < image.width; x += 1) {
      for (let byteIndex = 0; byteIndex < bytesPerColumn; byteIndex += 1) {
        let value = 0;

        for (let bit = 0; bit < 8; bit += 1) {
          const localY = byteIndex * 8 + bit;

          if (localY < bandHeight && Support.isBlackDot(image, x, bandStart + localY)) {
            value |= 1 << (7 - bit);
          }
        }

        bytes.push(value);
      }
    }

    bytes.push(0x0a);
  }

  bytes.push(0x1b, 0x32);

  return Support.ok(bytes);
};

const graphicsFragment = (
  image: Support.ValidatedImage,
  yStart: number,
  height: number,
  highDensityHorizontal: boolean,
  highDensityVertical: boolean,
): Support.Result<ReadonlyArray<number>> => {
  if (image.width > 65535 || height > 65535) {
    return Support.fail("escpos", "Graphics image is too large");
  }

  const xm = highDensityHorizontal ? 0x01 : 0x02;
  const ym = highDensityVertical ? 0x01 : 0x02;

  const data: Array<number> = [
    0x30,
    xm,
    ym,
    0x31,
    image.width & 0xff,
    (image.width >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
    ...packRasterRows(image, yStart, height),
  ];

  const length = data.length + 2;

  return Support.ok([
    0x1d,
    0x28,
    0x4c,
    length & 0xff,
    (length >> 8) & 0xff,
    0x30,
    0x70,
    ...data,
    0x1d,
    0x28,
    0x4c,
    0x02,
    0x00,
    0x30,
    0x32,
  ]);
};

const rasterImageBytes = (
  image: Doc.RasterImageData,
  profile: Option.Option<Profile.Profile>,
  options?: Doc.RasterImageOptions,
): Support.Result<ReadonlyArray<number>> => {
  const validated = Support.validateRasterImage("escpos", image);

  if (!validated.ok) {
    return validated;
  }

  if (Option.isSome(profile)) {
    const maxWidth = Profile.imageWidthPixels(profile.value);

    if (Option.isSome(maxWidth) && validated.value.width > maxWidth.value) {
      return Support.fail(
        "escpos",
        `Raster image width ${validated.value.width} exceeds profile max ${maxWidth.value}`,
      );
    }
  }

  const modeResult = resolveImageMode(profile, options);

  if (!modeResult.ok) {
    return modeResult;
  }

  const fragmentResult = resolveFragmentHeight(options);

  if (!fragmentResult.ok) {
    return fragmentResult;
  }

  const parsed = validated.value;
  const mode = modeResult.value;
  const fragmentHeight = fragmentResult.value;
  const highDensityHorizontal = options?.highDensityHorizontal ?? true;
  const highDensityVertical = options?.highDensityVertical ?? true;
  const out: Array<number> = [];
  const widthBytes = Math.ceil(parsed.width / 8);
  const graphicsMaxRows = Math.max(1, Math.floor((65535 - 10) / widthBytes));

  const fragmentStep =
    mode === "graphics" ? Math.min(fragmentHeight, graphicsMaxRows) : fragmentHeight;

  for (let y = 0; y < parsed.height; y += fragmentStep) {
    const height = Math.min(fragmentStep, parsed.height - y);

    const encoded = Match.value(mode).pipe(
      Match.when("raster", () =>
        rasterFragment(parsed, y, height, highDensityHorizontal, highDensityVertical),
      ),
      Match.when("column", () =>
        columnFragment(parsed, y, height, highDensityHorizontal, highDensityVertical),
      ),
      Match.when("graphics", () =>
        graphicsFragment(parsed, y, height, highDensityHorizontal, highDensityVertical),
      ),
      Match.exhaustive,
    );

    if (!encoded.ok) {
      return encoded;
    }

    for (const byte of encoded.value) {
      out.push(byte);
    }
  }

  return Support.ok(out);
};

const barcodeBytes = (
  data: string,
  options: Doc.BarcodeOptions,
  profile: Option.Option<Profile.Profile>,
): Support.Result<ReadonlyArray<number>> => {
  const id = barcodeId(options.symbology);
  const mode = resolveBarcodeMode(options, profile, id);

  if (mode === "raster") {
    const image = Support.barcodeRasterImage("escpos", data, options);

    if (!image.ok) {
      return image;
    }

    return rasterImageBytes(image.value, profile);
  }

  const validated = Support.validateBarcodeData("escpos", data, options.symbology);

  if (!validated.ok) {
    return validated;
  }

  if (Option.isSome(profile) && !supportsNativeBarcode(profile, options.symbology)) {
    return Support.fail(
      "escpos",
      `Printer profile "${profile.value.name}" does not support native ${options.symbology} barcodes`,
    );
  }

  const height = Support.resolveBarcodeHeight("escpos", options);

  if (!height.ok) {
    return height;
  }

  const width = Support.resolveBarcodeWidth("escpos", options);

  if (!width.ok) {
    return width;
  }

  const position = Support.resolveBarcodeTextPosition("escpos", options);

  if (!position.ok) {
    return position;
  }

  const hriFont = Support.resolveBarcodeHriFont("escpos", options);

  if (!hriFont.ok) {
    return hriFont;
  }

  if (Option.isNone(id)) {
    return Support.fail("escpos", "Unsupported barcode symbology");
  }

  const idValue = id.value;

  const positionByte = Match.value(position.value).pipe(
    Match.when("off", () => 0x00),
    Match.when("above", () => 0x01),
    Match.when("below", () => 0x02),
    Match.when("both", () => 0x03),
    Match.exhaustive,
  );

  const bytes: Array<number> = [
    0x1d,
    0x68,
    height.value,
    0x1d,
    0x77,
    width.value,
    0x1d,
    0x66,
    hriFont.value === "B" ? 0x01 : 0x00,
    0x1d,
    0x48,
    positionByte,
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

const qrModelByte = (model: Doc.QrCodeModel): number => {
  if (model === 1) {
    return 0x31;
  }

  if (model === "micro") {
    return 0x33;
  }

  return 0x32;
};

const qrMode = (
  options: Doc.QrCodeOptions,
  profile: Option.Option<Profile.Profile>,
): Support.Result<"native" | "raster"> => {
  if (options.mode === "raster") {
    return Support.ok("raster");
  }

  if (options.mode === "native") {
    if (Option.isSome(profile) && !Profile.supports(profile.value, "qrCode")) {
      return Support.fail(
        "escpos",
        `Printer profile "${profile.value.name}" does not support native QR codes`,
      );
    }

    return Support.ok("native");
  }

  if (Option.isSome(profile) && !Profile.supports(profile.value, "qrCode")) {
    return Support.ok("raster");
  }

  return Support.ok("native");
};

const qrBytes = (
  data: string,
  options: Doc.QrCodeOptions,
  profile: Option.Option<Profile.Profile>,
): Support.Result<ReadonlyArray<number>> => {
  const mode = qrMode(options, profile);

  if (!mode.ok) {
    return mode;
  }

  if (mode.value === "raster") {
    const image = Support.qrCodeRasterImage("escpos", data, options);

    if (!image.ok) {
      return image;
    }

    return rasterImageBytes(image.value, profile);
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
    qrModelByte(request.value.model),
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

const resolveCutMode = (
  mode: Doc.CutMode,
  profile: Option.Option<Profile.Profile>,
): Support.Result<Doc.CutMode> => {
  if (Option.isNone(profile)) {
    return Support.ok(mode);
  }

  const active = profile.value;
  const full = Profile.supports(active, "paperFullCut");
  const partial = Profile.supports(active, "paperPartCut");

  if (mode === "partial" && partial) {
    return Support.ok("partial");
  }

  if (mode === "full" && full) {
    return Support.ok("full");
  }

  if (full) {
    return Support.ok("full");
  }

  if (partial) {
    return Support.ok("partial");
  }

  return Support.fail("escpos", `Printer profile "${active.name}" does not support paper cutting`);
};

const cutBytes = (
  mode: Doc.CutMode,
  profile: Option.Option<Profile.Profile>,
  feed?: boolean | number,
): Support.Result<ReadonlyArray<number>> => {
  if (feed === false) {
    return Support.ok([0x1d, 0x56, 0x42, 0x00]);
  }

  const resolvedMode = resolveCutMode(mode, profile);

  if (!resolvedMode.ok) {
    return resolvedMode;
  }

  const lines = feed === undefined || feed === true ? 6 : feed;

  if (!Number.isInteger(lines) || lines < 0 || lines > 255) {
    return Support.fail("escpos", "Cut feed lines must be an integer between 0 and 255");
  }

  const cut = [0x1d, 0x56, resolvedMode.value === "partial" ? 0x01 : 0x00];

  return Support.ok(lines === 0 ? cut : [0x1b, 0x64, lines, ...cut]);
};

const makeEncoder = (profile: Option.Option<Profile.Profile>): Support.ProtocolEncoder => ({
  protocol: "escpos",
  defaultWidth: Option.match(profile, {
    onNone: () => 42,
    onSome: (active) => Profile.columnsFor(active),
  }),
  newline,
  init,
  alignment: alignmentBytes,
  bold: (enabled) => [0x1b, 0x45, enabled ? 0x01 : 0x00],
  underline: (enabled) => [0x1b, 0x2d, enabled ? 0x01 : 0x00],
  invert: (enabled) => [0x1d, 0x42, enabled ? 0x01 : 0x00],
  size: (width, height) => [0x1d, 0x21, ((width - 1) << 4) | (height - 1)],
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
  barcode: (data, options) => barcodeBytes(data, options, profile),
  qrCode: (data, options) => qrBytes(data, options, profile),
  rasterImage: (image, options) => rasterImageBytes(image, profile, options),
  cut: (mode, feed) => cutBytes(mode, profile, feed),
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
});

export const encode = (
  doc: Doc.Doc,
  options?: EncodeOptions,
): Effect.Effect<Uint8Array, PrinterEncodeError> =>
  Effect.suspend(() => {
    const profileResult = Support.resolveEncoderProfile("escpos", options?.profile);

    if (!profileResult.ok) {
      return Effect.fail(profileResult.error);
    }

    const encoded = Support.encodeDocument(makeEncoder(profileResult.value), doc, options);

    if (!encoded.ok) {
      return Effect.fail(encoded.error);
    }

    return Effect.succeed(encoded.value);
  });
