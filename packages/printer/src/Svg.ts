import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import type { Doc } from "./Doc.ts";
import * as Text from "./Text.ts";

export interface SvgOptions {
  readonly width?: number;
  readonly fontSize?: number;
  readonly padding?: number;
}

const defaultWidth = 320;

const defaultFontSize = 12;

const defaultPadding = 16;

const lineHeightRatio = 1.4;

const charWidthRatio = 0.6;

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

export const render = (document: Doc, options?: SvgOptions): string => {
  const width = resolvePositive(defaultWidth, options?.width);
  const fontSize = resolvePositive(defaultFontSize, options?.fontSize);
  const padding = resolvePadding(options?.padding);
  const charWidth = fontSize * charWidthRatio;
  const contentWidth = Math.max(charWidth, width - padding * 2);
  const columns = Math.max(1, Math.floor(contentWidth / charWidth));
  const lines = Text.renderLines(document, { width: columns });
  const lineHeight = fontSize * lineHeightRatio;
  const height = padding * 2 + Math.max(1, lines.length) * lineHeight;
  const widthText = formatNumber(width);
  const heightText = formatNumber(height);
  const fontSizeText = formatNumber(fontSize);
  const paddingText = formatNumber(padding);

  const textElements = Array.map(lines, (line, index) => {
    const baseline = padding + fontSize + index * lineHeight;

    return `    <text x="${paddingText}" y="${formatNumber(baseline)}" xml:space="preserve">${escapeXml(line)}</text>`;
  });

  const body = Array.join(
    [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${widthText}" height="${heightText}" viewBox="0 0 ${widthText} ${heightText}" role="img">`,
      `  <rect x="0" y="0" width="${widthText}" height="${heightText}" rx="4" fill="#fffdf8" stroke="#d8d2c4" stroke-width="1"/>`,
      `  <g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="${fontSizeText}" fill="#1f1f1f" white-space="pre">`,
      ...textElements,
      "  </g>",
      "</svg>",
    ],
    "\n",
  );

  return body;
};
