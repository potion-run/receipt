import * as Format from "@recipt/money/Format";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Predicate from "effect/Predicate";
import * as Str from "effect/String";
import type * as Model from "./Model.ts";
import type * as Tender from "./Tender.ts";

export interface RenderOptions {
  readonly width?: number;
  readonly locale?: string;
  readonly headerLines?: ReadonlyArray<string>;
  readonly footerLines?: ReadonlyArray<string>;
}

export const defaultRenderOptions: Required<RenderOptions> = {
  width: 42,
  locale: "en-US",
  headerLines: [],
  footerLines: [],
};

interface ResolvedOptions {
  readonly width: number;
  readonly locale: string;
  readonly headerLines: ReadonlyArray<string>;
  readonly footerLines: ReadonlyArray<string>;
}

const resolveWidth = (width?: number): number => {
  if (width === undefined || !Number.isFinite(width)) {
    return defaultRenderOptions.width;
  }

  const floored = Math.floor(width);

  return floored >= 1 ? floored : defaultRenderOptions.width;
};

const resolveOptions = (options?: RenderOptions): ResolvedOptions => ({
  width: resolveWidth(options?.width),
  locale: options?.locale ?? defaultRenderOptions.locale,
  headerLines: options?.headerLines ?? defaultRenderOptions.headerLines,
  footerLines: options?.footerLines ?? defaultRenderOptions.footerLines,
});

const chunks = (text: string, width: number): ReadonlyArray<string> => {
  const output: Array<string> = [];
  let remaining = text;

  while (remaining.length > width) {
    output.push(Str.slice(remaining, 0, width));
    remaining = Str.slice(remaining, width);
  }

  if (remaining.length > 0) {
    output.push(remaining);
  }

  return output;
};

const wrapText = (text: string, width: number): ReadonlyArray<string> => {
  const limit = Math.max(1, width);
  const output: Array<string> = [];

  for (const hardLine of Str.split(text, /\r\n|\r|\n/u)) {
    const trimmed = Str.trim(hardLine);

    if (trimmed.length === 0) {
      continue;
    }

    let current = "";

    for (const word of Str.split(trimmed, /[ \t]+/u)) {
      if (word.length > limit) {
        if (current.length > 0) {
          output.push(current);
          current = "";
        }

        for (const piece of chunks(word, limit)) {
          output.push(piece);
        }

        continue;
      }

      if (current.length === 0) {
        current = word;
        continue;
      }

      if (current.length + 1 + word.length <= limit) {
        current = `${current} ${word}`;
        continue;
      }

      output.push(current);
      current = word;
    }

    if (current.length > 0) {
      output.push(current);
    }
  }

  return output;
};

const rightAlign = (line: string, prefix: string, width: number): string => {
  const padding = Math.max(0, width - prefix.length - line.length);

  return `${prefix}${Str.repeat(" ", padding)}${line}`;
};

const layoutRow = (
  left: string,
  right: string,
  width: number,
  indent = 0,
): ReadonlyArray<string> => {
  const safeIndent = Math.min(Math.max(0, indent), Math.max(0, width - 1));
  const prefix = Str.repeat(" ", safeIndent);
  const innerWidth = Math.max(1, width - prefix.length);
  const leftLines = wrapText(left, innerWidth);
  const rightLines = wrapText(right, innerWidth);

  if (rightLines.length === 0) {
    return Array.map(leftLines, (line) => `${prefix}${line}`);
  }

  if (leftLines.length === 0) {
    return Array.map(rightLines, (line) => rightAlign(line, prefix, width));
  }

  const lastIndex = leftLines.length - 1;
  const lastLeft = leftLines[lastIndex];
  const firstRight = rightLines[0];

  if (
    rightLines.length === 1 &&
    lastLeft !== undefined &&
    firstRight !== undefined &&
    lastLeft.length + 1 + firstRight.length <= innerWidth
  ) {
    const gap = innerWidth - lastLeft.length - firstRight.length;
    const attached = `${prefix}${lastLeft}${Str.repeat(" ", gap)}${firstRight}`;
    const prior = Array.map(Array.take(leftLines, lastIndex), (line) => `${prefix}${line}`);

    return Array.append(prior, attached);
  }

  const leftOutput = Array.map(leftLines, (line) => `${prefix}${line}`);
  const rightOutput = Array.map(rightLines, (line) => rightAlign(line, prefix, width));

  return Array.appendAll(leftOutput, rightOutput);
};

const formatMoney = (money: Money.Money<string>, locale: string): string =>
  Format.format(money, locale);

const formatDiscount = (amount: Money.Money<string>, locale: string): string => {
  if (Money.isZero(amount)) {
    return formatMoney(amount, locale);
  }

  if (Money.isNegative(amount)) {
    return `+${formatMoney(Money.abs(amount), locale)}`;
  }

  return `-${formatMoney(amount, locale)}`;
};

const formatQuantity = (quantity: Model.LineItem["quantity"]): string => {
  const value = quantity.value;
  const remainder = value.numerator % value.denominator;

  if (remainder === 0n) {
    return (value.numerator / value.denominator).toString();
  }

  const negative = value.numerator < 0n;
  const magnitude = negative ? -value.numerator : value.numerator;
  const integer = magnitude / value.denominator;
  const fraction = ((magnitude % value.denominator) * 10000n) / value.denominator;

  if (fraction === 0n) {
    return `${value.numerator}/${value.denominator}`;
  }

  const sign = negative ? "-" : "";
  const fractionText = Str.replace(Str.padStart(fraction.toString(), 4, "0"), /0+$/u, "");

  return `${sign}${integer}.${fractionText}`;
};

const lineItemRows = (
  line: Model.LineItem,
  width: number,
  locale: string,
): ReadonlyArray<string> => {
  const quantityText = `${formatQuantity(line.quantity)} ${line.quantity.unit.symbol}`;

  const mainRows = layoutRow(
    line.name,
    `${quantityText} @ ${formatMoney(line.unitPrice, locale)}`,
    width,
  );

  const modifierRows = Array.flatMap(line.modifiers, (modifier) => {
    const modifierQuantity = `${formatQuantity(modifier.quantity)} ${modifier.quantity.unit.symbol}`;

    return layoutRow(
      `+ ${modifier.name}`,
      `${modifierQuantity} @ ${formatMoney(modifier.unitPrice, locale)}`,
      width,
      2,
    );
  });

  return Array.appendAll(mainRows, modifierRows);
};

const taxLabel = (taxLine: Model.TaxLine): string =>
  taxLine.included ? `${taxLine.name} (included)` : taxLine.name;

const tenderLabel = (tender: Tender.Tender): string => {
  if (Predicate.isTagged(tender, "Cash")) {
    return "Cash";
  }

  if (Predicate.isTagged(tender, "Card")) {
    return tender.reference === undefined ? "Card" : `Card ${tender.reference}`;
  }

  if (Predicate.isTagged(tender, "GiftCard")) {
    return tender.code === undefined ? "Gift card" : `Gift card ${tender.code}`;
  }

  if (Predicate.isTagged(tender, "StoreCredit")) {
    return tender.accountId === undefined ? "Store credit" : `Store credit ${tender.accountId}`;
  }

  return tender.memberId === undefined ? "Loyalty points" : `Loyalty points ${tender.memberId}`;
};

const summaryRows = (
  receipt: Model.ReceiptSnapshot,
  width: number,
  locale: string,
): ReadonlyArray<string> => {
  const totals = receipt.totals;

  const rows: Array<ReadonlyArray<string>> = [
    layoutRow("Gross", formatMoney(totals.gross, locale), width),
  ];

  if (!Money.isZero(totals.discounts)) {
    rows.push(layoutRow("Discounts", formatDiscount(totals.discounts, locale), width));
  }

  if (!Money.isZero(totals.fees)) {
    rows.push(layoutRow("Fees", formatMoney(totals.fees, locale), width));
  }

  if (!Money.isZero(totals.tax)) {
    rows.push(layoutRow("Tax", formatMoney(totals.tax, locale), width));
  }

  if (!Money.isZero(totals.rounding)) {
    rows.push(layoutRow("Rounding", formatMoney(totals.rounding, locale), width));
  }

  if (!Money.isZero(totals.tip)) {
    rows.push(layoutRow("Tip", formatMoney(totals.tip, locale), width));
  }

  rows.push(layoutRow("Total", formatMoney(totals.grandTotal, locale), width));

  return Array.flatten(rows);
};

const settlementRows = (
  settlement: Tender.Settlement,
  width: number,
  locale: string,
): ReadonlyArray<string> => {
  const tenderRows = Array.flatMap(settlement.tenders, (tender) =>
    layoutRow(tenderLabel(tender), formatMoney(tender.amount, locale), width),
  );

  const rows: Array<ReadonlyArray<string>> = [
    tenderRows,
    layoutRow("Paid", formatMoney(settlement.amountPaid, locale), width),
    layoutRow("Change", formatMoney(settlement.changeDue, locale), width),
    layoutRow("Balance", formatMoney(settlement.balanceDue, locale), width),
  ];

  if (!Money.isZero(settlement.cashRoundingDelta)) {
    rows.push(layoutRow("Cash rounding", formatMoney(settlement.cashRoundingDelta, locale), width));
  }

  return Array.flatten(rows);
};

export const render = (
  receipt: Model.ReceiptSnapshot,
  options: RenderOptions = {},
  settlement?: Tender.Settlement,
): ReadonlyArray<string> => {
  const resolved = resolveOptions(options);
  const { width, locale } = resolved;
  const separator = Str.repeat("-", width);
  const strongSeparator = Str.repeat("=", width);
  const headerRows = Array.flatMap(resolved.headerLines, (line) => wrapText(line, width));
  const footerRows = Array.flatMap(resolved.footerLines, (line) => wrapText(line, width));
  const lineRows = Array.flatMap(receipt.lines, (line) => lineItemRows(line, width, locale));

  const adjustmentRows = Array.flatMap(receipt.adjustments, (adjustment) =>
    layoutRow(adjustment.label, formatDiscount(adjustment.amount, locale), width),
  );

  const feeRows = Array.flatMap(receipt.fees, (fee) =>
    layoutRow(fee.name, formatMoney(fee.amount, locale), width),
  );

  const taxRows = Array.flatMap(receipt.taxLines, (taxLine) =>
    layoutRow(taxLabel(taxLine), formatMoney(taxLine.amount, locale), width),
  );

  const tipRows = Array.flatMap(receipt.tips, (tip) =>
    layoutRow("Tip", formatMoney(tip.amount, locale), width),
  );

  const roundingRows = Array.flatMap(receipt.rounding, (rounding) =>
    layoutRow("Rounding", formatMoney(rounding.amount, locale), width),
  );

  const detailRows = Array.flatten([
    lineRows,
    adjustmentRows,
    feeRows,
    taxRows,
    tipRows,
    roundingRows,
  ]);

  const top = Array.appendAll(headerRows, [strongSeparator]);
  const withDetails = Array.appendAll(top, detailRows);

  const withSummary = Array.appendAll(
    withDetails,
    Array.appendAll([separator], summaryRows(receipt, width, locale)),
  );

  const withSettlement =
    settlement === undefined
      ? withSummary
      : Array.appendAll(
          withSummary,
          Array.appendAll([separator], settlementRows(settlement, width, locale)),
        );

  const withFooter =
    footerRows.length === 0
      ? withSettlement
      : Array.appendAll(withSettlement, Array.appendAll([strongSeparator], footerRows));

  return withFooter;
};
