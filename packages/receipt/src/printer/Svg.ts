import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { BitRun, QrMatrix } from "../barcode/Model.ts";
import * as Qr from "../barcode/Qr.ts";
import * as Render from "../barcode/Render.ts";
import * as Doc from "./Doc.ts";
import * as Support from "./EncoderSupport.ts";
import * as Text from "./Text.ts";

export interface SvgOptions {
  readonly width?: number;
  readonly fontSize?: number;
  readonly padding?: number;
}

interface TextBlock {
  readonly kind: "TextBlock";
  readonly lines: ReadonlyArray<string>;
}

interface BarcodeBlock {
  readonly kind: "BarcodeBlock";
  readonly bitRun: BitRun;
  readonly options: Doc.BarcodeOptions;
  readonly align: Doc.Alignment;
}

interface QrBlock {
  readonly kind: "QrBlock";
  readonly matrix: QrMatrix;
  readonly align: Doc.Alignment;
}

type Block = TextBlock | BarcodeBlock | QrBlock;

interface LayoutContext {
  readonly columns: number;
  readonly align: Doc.Alignment;
}

interface RenderLayout {
  readonly padding: number;
  readonly contentWidth: number;
  readonly fontSize: number;
  readonly lineHeight: number;
}

interface RenderedBlock {
  readonly elements: ReadonlyArray<string>;
  readonly height: number;
}

const defaultWidth = 320;

const defaultFontSize = 12;

const defaultPadding = 16;

const lineHeightRatio = 1.4;

const charWidthRatio = 0.6;

const defaultBarcodeHeight = 60;

const barcodeQuietZone = 10;

const qrQuietZone = 4;

const maxQrModuleSize = 8;

const resolvePositive = (fallback: number, value?: number): number => {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }

  return value;
};

const resolvePadding = (value?: number): number => {
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    return defaultPadding;
  }

  return value;
};

const resolveBarcodeHeight = (options: Doc.BarcodeOptions): number => {
  const value = options.height;

  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return defaultBarcodeHeight;
  }

  return value;
};

const formatNumber = (value: number): string => `${Math.round(value * 100) / 100}`;

const sanitizeXmlText = (value: string): string => {
  const output: Array<string> = [];

  for (const character of value) {
    const code = Option.getOrElse(Str.charCodeAt(character, 0), () => 0);
    const invalid = code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31);

    output.push(invalid ? " " : character);
  }

  return Array.join(output, "");
};

const escapeXml = (value: string): string => {
  const controls = sanitizeXmlText(value);
  const ampersands = Str.replace(controls, /&/gu, "&amp;");
  const lessThan = Str.replace(ampersands, /</gu, "&lt;");
  const greaterThan = Str.replace(lessThan, />/gu, "&gt;");
  const doubleQuotes = Str.replace(greaterThan, /"/gu, "&quot;");

  return Str.replace(doubleQuotes, /'/gu, "&apos;");
};

const alignTextLines = (
  lines: ReadonlyArray<string>,
  align: Doc.Alignment,
  width: number,
): ReadonlyArray<string> =>
  Array.map(lines, (line) => {
    const clipped = Str.slice(line, 0, width);
    const padding = Math.max(0, width - clipped.length);

    if (align === "right") {
      return `${Str.repeat(" ", padding)}${clipped}`;
    }

    if (align === "center") {
      return `${Str.repeat(" ", Math.floor(padding / 2))}${clipped}`;
    }

    return clipped;
  });

const textBlocks = (document: Doc.Doc, context: LayoutContext): ReadonlyArray<Block> => {
  const lines = Text.renderLines(document, { width: context.columns });

  if (lines.length === 0) {
    return [];
  }

  return [
    {
      kind: "TextBlock",
      lines: alignTextLines(lines, context.align, context.columns),
    },
  ];
};

const barcodeBlocks = (
  data: string,
  options: Doc.BarcodeOptions,
  context: LayoutContext,
): ReadonlyArray<Block> => {
  const encoded = Support.encodeBarcodeResult(data, options.symbology);

  if (Result.isFailure(encoded)) {
    return textBlocks(Doc.barcode(data, options), context);
  }

  return [
    {
      kind: "BarcodeBlock",
      bitRun: encoded.success,
      options,
      align: context.align,
    },
  ];
};

const qrBlocks = (
  data: string,
  options: Doc.QrCodeOptions,
  context: LayoutContext,
): ReadonlyArray<Block> => {
  const encodeOptions =
    options.errorCorrection === undefined
      ? undefined
      : { errorCorrection: options.errorCorrection };

  const encoded = Qr.encodeTextResult(data, encodeOptions);

  if (Result.isFailure(encoded)) {
    return textBlocks(Doc.qrCode(data, options), context);
  }

  return [
    {
      kind: "QrBlock",
      matrix: encoded.success,
      align: context.align,
    },
  ];
};

const collectBlocks = (document: Doc.Doc, context: LayoutContext): ReadonlyArray<Block> =>
  Match.value(document).pipe(
    Match.tag("Align", (node) => collectBlocks(node.doc, { ...context, align: node.align })),
    Match.tag("Style", (node) => collectBlocks(node.doc, context)),
    Match.tag("Concat", (node) =>
      Array.flatMap(node.docs, (child) => collectBlocks(child, context)),
    ),
    Match.tag("Barcode", (node) => barcodeBlocks(node.data, node.options, context)),
    Match.tag("QrCode", (node) => qrBlocks(node.data, node.options, context)),
    Match.orElse((node) => textBlocks(node, context)),
  );

const alignedX = (
  padding: number,
  contentWidth: number,
  blockWidth: number,
  align: Doc.Alignment,
): number => {
  const free = Math.max(0, contentWidth - blockWidth);

  if (align === "center") {
    return padding + Math.floor(free / 2);
  }

  if (align === "right") {
    return padding + free;
  }

  return padding;
};

const renderTextBlock = (block: TextBlock, y: number, layout: RenderLayout): RenderedBlock => {
  const paddingText = formatNumber(layout.padding);

  const elements = Array.map(block.lines, (line, index) => {
    const baseline = y + layout.fontSize + index * layout.lineHeight;

    return `    <text x="${paddingText}" y="${formatNumber(baseline)}" xml:space="preserve">${escapeXml(line)}</text>`;
  });

  return { elements, height: block.lines.length * layout.lineHeight };
};

const barcodeTextAnchor = (align: Doc.Alignment): string =>
  Match.value(align).pipe(
    Match.when("center", () => "middle"),
    Match.when("right", () => "end"),
    Match.when("left", () => "start"),
    Match.exhaustive,
  );

const barcodeTextX = (align: Doc.Alignment, x: number, width: number): number =>
  Match.value(align).pipe(
    Match.when("center", () => x + width / 2),
    Match.when("right", () => x + width),
    Match.when("left", () => x),
    Match.exhaustive,
  );

const barcodeTextPosition = (options: Doc.BarcodeOptions): "off" | "above" | "below" | "both" =>
  options.textPosition === undefined
    ? options.showText === false
      ? "off"
      : "below"
    : options.textPosition;

const renderBarcodeBlock = (
  block: BarcodeBlock,
  y: number,
  layout: RenderLayout,
): RenderedBlock => {
  const bitLength = block.bitRun.bits.length;

  const moduleWidth = Math.max(
    1,
    Math.floor(layout.contentWidth / Math.max(1, bitLength + barcodeQuietZone * 2)),
  );

  const barHeight = resolveBarcodeHeight(block.options);
  const textPosition = barcodeTextPosition(block.options);
  const showAbove = textPosition === "above" || textPosition === "both";
  const showBelow = textPosition === "below" || textPosition === "both";

  const path = Render.bitRunToSvgPath(block.bitRun, {
    moduleWidth,
    height: barHeight,
    quietZone: barcodeQuietZone,
  });

  const x = alignedX(layout.padding, layout.contentWidth, path.width, block.align);
  const pathY = showAbove ? y + layout.lineHeight : y;
  const anchor = barcodeTextAnchor(block.align);
  const textX = barcodeTextX(block.align, x, path.width);
  const elements: Array<string> = [];

  if (showAbove) {
    elements.push(
      `    <text x="${formatNumber(textX)}" y="${formatNumber(y + layout.fontSize)}" text-anchor="${anchor}" xml:space="preserve">${escapeXml(block.bitRun.text)}</text>`,
    );
  }

  elements.push(
    `    <path d="${path.path}" transform="translate(${formatNumber(x)} ${formatNumber(pathY)})" fill="#1f1f1f"/>`,
  );

  if (showBelow) {
    const baseline = pathY + barHeight + layout.fontSize;

    elements.push(
      `    <text x="${formatNumber(textX)}" y="${formatNumber(baseline)}" text-anchor="${anchor}" xml:space="preserve">${escapeXml(block.bitRun.text)}</text>`,
    );
  }

  const textLines = (showAbove ? 1 : 0) + (showBelow ? 1 : 0);

  return { elements, height: barHeight + textLines * layout.lineHeight };
};

const renderQrBlock = (block: QrBlock, y: number, layout: RenderLayout): RenderedBlock => {
  const totalModules = block.matrix.size + qrQuietZone * 2;

  const moduleSize = Math.min(
    maxQrModuleSize,
    Math.max(1, Math.floor(layout.contentWidth / Math.max(1, totalModules))),
  );

  const path = Render.qrMatrixToSvgPath(block.matrix, {
    moduleSize,
    quietZone: qrQuietZone,
  });

  const x = alignedX(layout.padding, layout.contentWidth, path.width, block.align);

  const elements = [
    `    <path d="${path.path}" transform="translate(${formatNumber(x)} ${formatNumber(y)})" fill="#1f1f1f"/>`,
  ];

  return { elements, height: path.height };
};

const renderBlock = (block: Block, y: number, layout: RenderLayout): RenderedBlock => {
  if (block.kind === "TextBlock") {
    return renderTextBlock(block, y, layout);
  }

  if (block.kind === "BarcodeBlock") {
    return renderBarcodeBlock(block, y, layout);
  }

  return renderQrBlock(block, y, layout);
};

export const render = (document: Doc.Doc, options?: SvgOptions): string => {
  const width = resolvePositive(defaultWidth, options?.width);
  const fontSize = resolvePositive(defaultFontSize, options?.fontSize);
  const padding = resolvePadding(options?.padding);
  const charWidth = fontSize * charWidthRatio;
  const contentWidth = Math.max(charWidth, width - padding * 2);
  const columns = Math.max(1, Math.floor(contentWidth / charWidth));
  const lineHeight = fontSize * lineHeightRatio;
  const blocks = collectBlocks(document, { columns, align: "left" });
  const layout: RenderLayout = { padding, contentWidth, fontSize, lineHeight };
  const elements: Array<string> = [];

  let cursor = padding;

  for (const block of blocks) {
    const rendered = renderBlock(block, cursor, layout);

    for (const element of rendered.elements) {
      elements.push(element);
    }

    cursor += rendered.height;
  }

  const contentHeight = blocks.length === 0 ? lineHeight : cursor - padding;
  const height = padding * 2 + contentHeight;
  const widthText = formatNumber(width);
  const heightText = formatNumber(height);
  const fontSizeText = formatNumber(fontSize);

  const body = Array.join(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${widthText}" height="${heightText}" viewBox="0 0 ${widthText} ${heightText}" role="img">`,
      `  <rect x="0" y="0" width="${widthText}" height="${heightText}" rx="4" fill="#fffdf8" stroke="#d8d2c4" stroke-width="1"/>`,
      `  <g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="${fontSizeText}" fill="#1f1f1f" white-space="pre">`,
      ...elements,
      "  </g>",
      "</svg>",
    ],
    "\n",
  );

  return body;
};
