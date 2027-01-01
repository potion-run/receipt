import * as Array from "effect/Array";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type * as Model from "../Model.ts";
import * as Format from "../money/Format.ts";
import * as Money from "../money/Money.ts";
import type * as Refund from "../Refund.ts";
import type * as ShiftReport from "../ShiftReport.ts";
import * as Tender from "../Tender.ts";

export type Alignment = "left" | "center" | "right";

export type CutMode = "full" | "partial";

export type BarcodeSymbology = "code128" | "ean13" | "ean8" | "upca" | "upce" | "code39" | "itf14";

export type BarcodeMode = "native" | "raster" | "auto";

export type BarcodeTextPosition = "off" | "above" | "below" | "both";

export type BarcodeHriFont = "A" | "B";

export type TextSize = 1 | 2;

export interface TextStyle {
  readonly bold?: boolean;
  readonly underline?: boolean;
  readonly invert?: boolean;
  readonly width?: TextSize;
  readonly height?: TextSize;
}

export interface ColumnSpec {
  readonly text: string;
  readonly align?: Alignment;
  readonly width?: number;
}

export interface BarcodeOptions {
  readonly symbology: BarcodeSymbology;
  readonly height?: number;
  readonly width?: number;
  readonly showText?: boolean;
  readonly textPosition?: BarcodeTextPosition;
  readonly hriFont?: BarcodeHriFont;
  readonly mode?: BarcodeMode;
}

export type QrCodeModel = 1 | 2 | "micro";

export interface QrCodeOptions {
  readonly size?: number;
  readonly errorCorrection?: "L" | "M" | "Q" | "H";
  readonly model?: QrCodeModel;
  readonly mode?: BarcodeMode;
}

export interface RasterImageData {
  readonly width: number;
  readonly height: number;
  readonly pixels: ReadonlyArray<number>;
}

export type ImageMode = "raster" | "column" | "graphics";

export interface RasterImageOptions {
  readonly mode?: ImageMode;
  readonly fragmentHeight?: number;
  readonly highDensityHorizontal?: boolean;
  readonly highDensityVertical?: boolean;
}

export interface CutOptions {
  readonly feed?: boolean | number;
}

type Tagged<Tag extends string> = Readonly<Record<"_tag", Tag>>;

export type Doc =
  | Tagged<"Empty">
  | (Tagged<"Text"> & { readonly value: string })
  | (Tagged<"Line"> & { readonly value: string })
  | (Tagged<"Columns"> & { readonly columns: ReadonlyArray<ColumnSpec> })
  | (Tagged<"Rule"> & { readonly char: string })
  | (Tagged<"Feed"> & { readonly lines: number })
  | (Tagged<"Align"> & { readonly align: Alignment; readonly doc: Doc })
  | (Tagged<"Style"> & { readonly style: TextStyle; readonly doc: Doc })
  | (Tagged<"Concat"> & { readonly docs: ReadonlyArray<Doc> })
  | (Tagged<"Barcode"> & { readonly data: string; readonly options: BarcodeOptions })
  | (Tagged<"QrCode"> & { readonly data: string; readonly options: QrCodeOptions })
  | (Tagged<"RasterImage"> & {
      readonly image: RasterImageData;
      readonly options?: RasterImageOptions;
    })
  | (Tagged<"Cut"> & { readonly mode: CutMode; readonly feed?: boolean | number })
  | (Tagged<"CashDrawerPulse"> & { readonly pin: 0 | 1 })
  | (Tagged<"Beep"> & { readonly count: number });

const AlignmentSchema = Schema.Literals(["left", "center", "right"]);

const CutModeSchema = Schema.Literals(["full", "partial"]);

const BarcodeSymbologySchema = Schema.Literals([
  "code128",
  "ean13",
  "ean8",
  "upca",
  "upce",
  "code39",
  "itf14",
]);

const BarcodeModeSchema = Schema.Literals(["native", "raster", "auto"]);

const BarcodeTextPositionSchema = Schema.Literals(["off", "above", "below", "both"]);

const BarcodeHriFontSchema = Schema.Literals(["A", "B"]);

const TextSizeSchema = Schema.Literals([1, 2]);

const QrErrorCorrectionSchema = Schema.Literals(["L", "M", "Q", "H"]);

const QrCodeModelSchema = Schema.Literals([1, 2, "micro"]);

const ImageModeSchema = Schema.Literals(["raster", "column", "graphics"]);

const CutFeedSchema = Schema.Union([Schema.Boolean, Schema.Finite]);

const DrawerPinSchema = Schema.Literals([0, 1]);

const TextStyleSchema = Schema.Struct({
  bold: Schema.optionalKey(Schema.Boolean),
  underline: Schema.optionalKey(Schema.Boolean),
  invert: Schema.optionalKey(Schema.Boolean),
  width: Schema.optionalKey(TextSizeSchema),
  height: Schema.optionalKey(TextSizeSchema),
});

const ColumnSpecSchema = Schema.Struct({
  text: Schema.String,
  align: Schema.optionalKey(AlignmentSchema),
  width: Schema.optionalKey(Schema.Finite),
});

const BarcodeOptionsSchema = Schema.Struct({
  symbology: BarcodeSymbologySchema,
  height: Schema.optionalKey(Schema.Finite),
  width: Schema.optionalKey(Schema.Finite),
  showText: Schema.optionalKey(Schema.Boolean),
  textPosition: Schema.optionalKey(BarcodeTextPositionSchema),
  hriFont: Schema.optionalKey(BarcodeHriFontSchema),
  mode: Schema.optionalKey(BarcodeModeSchema),
});

const QrCodeOptionsSchema = Schema.Struct({
  size: Schema.optionalKey(Schema.Finite),
  errorCorrection: Schema.optionalKey(QrErrorCorrectionSchema),
  model: Schema.optionalKey(QrCodeModelSchema),
  mode: Schema.optionalKey(BarcodeModeSchema),
});

const RasterImageDataSchema = Schema.Struct({
  width: Schema.Finite,
  height: Schema.Finite,
  pixels: Schema.Array(Schema.Finite),
});

const RasterImageOptionsSchema = Schema.Struct({
  mode: Schema.optionalKey(ImageModeSchema),
  fragmentHeight: Schema.optionalKey(Schema.Finite),
  highDensityHorizontal: Schema.optionalKey(Schema.Boolean),
  highDensityVertical: Schema.optionalKey(Schema.Boolean),
});

const EmptyDocSchema = Schema.TaggedStruct("Empty", {});

const TextDocSchema = Schema.TaggedStruct("Text", { value: Schema.String });

const LineDocSchema = Schema.TaggedStruct("Line", { value: Schema.String });

const ColumnsDocSchema = Schema.TaggedStruct("Columns", {
  columns: Schema.Array(ColumnSpecSchema),
});

const RuleDocSchema = Schema.TaggedStruct("Rule", { char: Schema.String });

const FeedDocSchema = Schema.TaggedStruct("Feed", { lines: Schema.Finite });

const DocRefSchema = Schema.suspend((): Schema.Codec<Doc> => DocSchema);

const AlignDocSchema = Schema.TaggedStruct("Align", {
  align: AlignmentSchema,
  doc: DocRefSchema,
});

const StyleDocSchema = Schema.TaggedStruct("Style", {
  style: TextStyleSchema,
  doc: DocRefSchema,
});

const ConcatDocSchema = Schema.TaggedStruct("Concat", { docs: Schema.Array(DocRefSchema) });

const BarcodeDocSchema = Schema.TaggedStruct("Barcode", {
  data: Schema.String,
  options: BarcodeOptionsSchema,
});

const QrCodeDocSchema = Schema.TaggedStruct("QrCode", {
  data: Schema.String,
  options: QrCodeOptionsSchema,
});

const RasterImageDocSchema = Schema.TaggedStruct("RasterImage", {
  image: RasterImageDataSchema,
  options: Schema.optionalKey(RasterImageOptionsSchema),
});

const CutDocSchema = Schema.TaggedStruct("Cut", {
  mode: CutModeSchema,
  feed: Schema.optionalKey(CutFeedSchema),
});

const CashDrawerPulseDocSchema = Schema.TaggedStruct("CashDrawerPulse", { pin: DrawerPinSchema });

const BeepDocSchema = Schema.TaggedStruct("Beep", { count: Schema.Finite });

export const DocSchema: Schema.Codec<Doc> = Schema.Union([
  EmptyDocSchema,
  TextDocSchema,
  LineDocSchema,
  ColumnsDocSchema,
  RuleDocSchema,
  FeedDocSchema,
  AlignDocSchema,
  StyleDocSchema,
  ConcatDocSchema,
  BarcodeDocSchema,
  QrCodeDocSchema,
  RasterImageDocSchema,
  CutDocSchema,
  CashDrawerPulseDocSchema,
  BeepDocSchema,
]);

export const empty: Doc = EmptyDocSchema.make({});

export const text = (value: string): Doc => TextDocSchema.make({ value });

export const line = (value: string): Doc => LineDocSchema.make({ value });

export const columns = (cols: ReadonlyArray<ColumnSpec>): Doc =>
  ColumnsDocSchema.make({ columns: cols });

export const keyValue = (left: string, right: string): Doc =>
  columns([
    { text: left, align: "left" },
    { text: right, align: "right" },
  ]);

export const rule = (char = "-"): Doc => RuleDocSchema.make({ char });

export const feed = (lines = 1): Doc => FeedDocSchema.make({ lines });

export const vsep = (docs: ReadonlyArray<Doc>): Doc => ConcatDocSchema.make({ docs });

export const align: {
  (align: Alignment): (doc: Doc) => Doc;
  (doc: Doc, align: Alignment): Doc;
} = dual(2, (doc: Doc, alignment: Alignment): Doc =>
  AlignDocSchema.make({ align: alignment, doc }),
);

export const center = (doc: Doc): Doc => align(doc, "center");

export const right = (doc: Doc): Doc => align(doc, "right");

export const style: {
  (style: TextStyle): (doc: Doc) => Doc;
  (doc: Doc, style: TextStyle): Doc;
} = dual(2, (doc: Doc, textStyle: TextStyle): Doc =>
  StyleDocSchema.make({ style: textStyle, doc }),
);

export const bold = (doc: Doc): Doc => style(doc, { bold: true });

export const underline = (doc: Doc): Doc => style(doc, { underline: true });

export const doubleSize = (doc: Doc): Doc => style(doc, { width: 2, height: 2 });

export const when = (condition: boolean, doc: Doc): Doc => (condition ? doc : empty);

export const barcode = (data: string, options: BarcodeOptions): Doc =>
  BarcodeDocSchema.make({ data, options });

export const qrCode = (data: string, options: QrCodeOptions = {}): Doc =>
  QrCodeDocSchema.make({ data, options });

export const rasterImage = (image: RasterImageData, options?: RasterImageOptions): Doc =>
  options === undefined
    ? RasterImageDocSchema.make({ image })
    : RasterImageDocSchema.make({ image, options });

export const cut = (mode: CutMode = "full", options?: CutOptions): Doc =>
  options?.feed === undefined
    ? CutDocSchema.make({ mode })
    : CutDocSchema.make({ mode, feed: options.feed });

export const openDrawer = (pin: 0 | 1 = 0): Doc => CashDrawerPulseDocSchema.make({ pin });

export const beep = (count = 1): Doc => BeepDocSchema.make({ count });

export interface ReceiptDocOptions {
  readonly locale?: string;
  readonly headerLines?: ReadonlyArray<string>;
  readonly footerLines?: ReadonlyArray<string>;
  readonly qrData?: string;
  readonly cutMode?: CutMode;
  readonly openCashDrawer?: boolean;
}

export interface KitchenTicketOptions {
  readonly station?: string;
  readonly orderId?: string;
  readonly table?: string;
  readonly courseFilter?: ReadonlyArray<string>;
  readonly cutMode?: CutMode;
}

export interface ShiftReportDocOptions {
  readonly title?: string;
  readonly locale?: string;
  readonly cutMode?: CutMode;
}

export interface RefundDocOptions {
  readonly title?: string;
  readonly locale?: string;
  readonly headerLines?: ReadonlyArray<string>;
  readonly footerLines?: ReadonlyArray<string>;
  readonly originalReceiptNumber?: string;
  readonly reason?: string;
  readonly cutMode?: CutMode;
  readonly openCashDrawer?: boolean;
}

const defaultLocale = "en-US";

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

const taxLabel = (taxLine: Model.TaxLine): string =>
  taxLine.included ? `${taxLine.name} (included)` : taxLine.name;

const lineItemDocs = (item: Model.LineItem, locale: string): ReadonlyArray<Doc> => {
  const quantityText = `${formatQuantity(item.quantity)} ${item.quantity.unit.symbol}`;
  const main = keyValue(item.name, `${quantityText} @ ${formatMoney(item.unitPrice, locale)}`);

  const modifierDocs = Array.map(item.modifiers, (modifier) => {
    const modifierQuantity = `${formatQuantity(modifier.quantity)} ${modifier.quantity.unit.symbol}`;

    return keyValue(
      `  + ${modifier.name}`,
      `${modifierQuantity} @ ${formatMoney(modifier.unitPrice, locale)}`,
    );
  });

  return Array.appendAll([main], modifierDocs);
};

const totalsDocs = (totals: Model.Totals, locale: string): ReadonlyArray<Doc> => {
  const docs: Array<Doc> = [keyValue("Gross", formatMoney(totals.gross, locale))];

  if (!Money.isZero(totals.discounts)) {
    docs.push(keyValue("Discounts", formatDiscount(totals.discounts, locale)));
  }

  if (!Money.isZero(totals.fees)) {
    docs.push(keyValue("Fees", formatMoney(totals.fees, locale)));
  }

  if (!Money.isZero(totals.tax)) {
    docs.push(keyValue("Tax", formatMoney(totals.tax, locale)));
  }

  if (!Money.isZero(totals.rounding)) {
    docs.push(keyValue("Rounding", formatMoney(totals.rounding, locale)));
  }

  if (!Money.isZero(totals.tip)) {
    docs.push(keyValue("Tip", formatMoney(totals.tip, locale)));
  }

  docs.push(keyValue("Total", formatMoney(totals.grandTotal, locale)));

  return docs;
};

const settlementDocs = (settlement: Tender.Settlement, locale: string): ReadonlyArray<Doc> => {
  const docs: Array<Doc> = Array.map(settlement.tenders, (tender) =>
    keyValue(Tender.label(tender), formatMoney(tender.amount, locale)),
  );

  docs.push(
    keyValue("Paid", formatMoney(settlement.amountPaid, locale)),
    keyValue("Change", formatMoney(settlement.changeDue, locale)),
    keyValue("Balance", formatMoney(settlement.balanceDue, locale)),
  );

  if (!Money.isZero(settlement.cashRoundingDelta)) {
    docs.push(keyValue("Cash rounding", formatMoney(settlement.cashRoundingDelta, locale)));
  }

  return docs;
};

export const fromReceipt = (
  receipt: Model.ReceiptSnapshot,
  settlement?: Tender.Settlement,
  options?: ReceiptDocOptions,
): Doc => {
  const locale = options?.locale ?? defaultLocale;
  const headerDocs = Array.map(options?.headerLines ?? [], (headerLine) => line(headerLine));
  const footerLines = options?.footerLines ?? [];
  const footerDocs = Array.map(footerLines, (footerLine) => line(footerLine));
  const itemDocs = Array.flatMap(receipt.lines, (item) => lineItemDocs(item, locale));

  const adjustmentDocs = Array.map(receipt.adjustments, (adjustment) =>
    keyValue(adjustment.label, formatDiscount(adjustment.amount, locale)),
  );

  const feeDocs = Array.map(receipt.fees, (fee) =>
    keyValue(fee.name, formatMoney(fee.amount, locale)),
  );

  const taxDocs = Array.map(receipt.taxLines, (taxLine) =>
    keyValue(taxLabel(taxLine), formatMoney(taxLine.amount, locale)),
  );

  const tipDocs = Array.map(receipt.tips, (tip) =>
    keyValue("Tip", formatMoney(tip.amount, locale)),
  );

  const roundingDocs = Array.map(receipt.rounding, (rounding) =>
    keyValue("Rounding", formatMoney(rounding.amount, locale)),
  );

  const docs: Array<Doc> = [];

  docs.push(...headerDocs, rule("="));
  docs.push(...itemDocs, ...adjustmentDocs, ...feeDocs, ...taxDocs, ...tipDocs, ...roundingDocs);
  docs.push(rule("-"));
  docs.push(...totalsDocs(receipt.totals, locale));

  if (settlement !== undefined) {
    docs.push(rule("-"));
    docs.push(...settlementDocs(settlement, locale));
  }

  if (footerDocs.length > 0) {
    docs.push(rule("="));
    docs.push(...footerDocs);
  }

  if (options?.qrData !== undefined) {
    docs.push(center(qrCode(options.qrData)));
  }

  if (options?.cutMode !== undefined) {
    docs.push(cut(options.cutMode));
  }

  if (options?.openCashDrawer === true) {
    docs.push(openDrawer(0));
  }

  return vsep(docs);
};

interface KitchenCourseBucket {
  readonly course: string;
  readonly lines: Array<Model.LineItem>;
}

interface KitchenSeatBucket {
  readonly seat: string;
  readonly courses: Array<KitchenCourseBucket>;
}

const kitchenBuckets = (lines: ReadonlyArray<Model.LineItem>): ReadonlyArray<KitchenSeatBucket> => {
  const seats: Array<KitchenSeatBucket> = [];

  for (const item of lines) {
    const seatKey = item.seat ?? "";
    const existingSeat = Array.findFirst(seats, (bucket) => bucket.seat === seatKey);
    let seat: KitchenSeatBucket;

    if (Option.isSome(existingSeat)) {
      seat = existingSeat.value;
    } else {
      seat = { seat: seatKey, courses: [] };
      seats.push(seat);
    }

    const courseKey = item.course ?? "";
    const existingCourse = Array.findFirst(seat.courses, (bucket) => bucket.course === courseKey);
    let course: KitchenCourseBucket;

    if (Option.isSome(existingCourse)) {
      course = existingCourse.value;
    } else {
      course = { course: courseKey, lines: [] };
      seat.courses.push(course);
    }

    course.lines.push(item);
  }

  return seats;
};

const kitchenItemDoc = (item: Model.LineItem): Doc => {
  const main = line(`${formatQuantity(item.quantity)} x ${item.name}`);

  const modifierDocs = Array.map(item.modifiers, (modifier) =>
    line(`  + ${formatQuantity(modifier.quantity)} x ${modifier.name}`),
  );

  return modifierDocs.length === 0 ? main : vsep(Array.appendAll([main], modifierDocs));
};

const kitchenCourseDoc = (course: KitchenCourseBucket): Doc => {
  const docs: Array<Doc> = [];

  if (course.course.length > 0) {
    docs.push(bold(line(`Course: ${course.course}`)));
  }

  docs.push(...Array.map(course.lines, kitchenItemDoc));

  return vsep(docs);
};

const kitchenSeatDoc = (seat: KitchenSeatBucket): Doc => {
  const docs: Array<Doc> = [];

  if (seat.seat.length > 0) {
    docs.push(bold(line(`Seat: ${seat.seat}`)));
  }

  docs.push(...Array.map(seat.courses, kitchenCourseDoc));

  return vsep(docs);
};

export const fromKitchenTicket = (
  receipt: Model.ReceiptSnapshot,
  options?: KitchenTicketOptions,
): Doc => {
  const filter = options?.courseFilter;

  const lines =
    filter === undefined
      ? receipt.lines
      : Array.filter(
          receipt.lines,
          (item) =>
            item.course !== undefined && Array.some(filter, (course) => course === item.course),
        );

  const title =
    options?.station === undefined ? "KITCHEN TICKET" : `KITCHEN TICKET - ${options.station}`;

  const docs: Array<Doc> = [center(bold(doubleSize(line(title))))];

  if (options?.orderId !== undefined) {
    docs.push(line(`Order: ${options.orderId}`));
  }

  if (options?.table !== undefined) {
    docs.push(line(`Table: ${options.table}`));
  }

  docs.push(rule("="));
  docs.push(...Array.map(kitchenBuckets(lines), kitchenSeatDoc));

  if (options?.cutMode !== undefined) {
    docs.push(cut(options.cutMode));
  }

  return vsep(docs);
};

const tenderKindLabel = (kind: ShiftReport.TenderTotal["kind"]): string => {
  if (kind === "cash") {
    return "Cash";
  }

  if (kind === "card") {
    return "Card";
  }

  if (kind === "gift-card") {
    return "Gift card";
  }

  if (kind === "store-credit") {
    return "Store credit";
  }

  if (kind === "loyalty-points") {
    return "Loyalty points";
  }

  return kind;
};

const refundLineName = (
  refundLine: Refund.RefundLine,
  originalReceipt?: Model.ReceiptSnapshot,
): string => {
  if (originalReceipt === undefined) {
    return refundLine.lineId;
  }

  const originalLine = Array.findFirst(
    originalReceipt.lines,
    (item) => item.id === refundLine.lineId,
  );

  return Option.isSome(originalLine) ? originalLine.value.name : refundLine.lineId;
};

const refundLineDocs = (
  refundLine: Refund.RefundLine,
  locale: string,
  originalReceipt?: Model.ReceiptSnapshot,
): ReadonlyArray<Doc> => {
  const name = refundLineName(refundLine, originalReceipt);
  const amount = formatMoney(refundLine.amount, locale);

  const quantityText =
    refundLine.quantity === undefined
      ? undefined
      : `${formatQuantity(refundLine.quantity)} ${refundLine.quantity.unit.symbol}`;

  const right = quantityText === undefined ? amount : `${quantityText}  ${amount}`;

  return [
    keyValue(name, right),
    keyValue("Discounts", formatDiscount(refundLine.discounts, locale)),
    keyValue("Tax", formatMoney(refundLine.tax, locale)),
  ];
};

const refundHeaderDocs = (options?: RefundDocOptions): ReadonlyArray<Doc> => {
  const title = options?.title ?? "REFUND";
  const headerDocs = Array.map(options?.headerLines ?? [], (headerLine) => line(headerLine));

  return [...headerDocs, center(bold(line(title))), rule("=")];
};

const refundReferenceDocs = (options?: RefundDocOptions): ReadonlyArray<Doc> => {
  const docs: Array<Doc> = [];

  if (options?.originalReceiptNumber !== undefined) {
    docs.push(keyValue("Original receipt", options.originalReceiptNumber));
  }

  if (options?.reason !== undefined) {
    docs.push(keyValue("Reason", options.reason));
  }

  return docs;
};

const refundFooterDocs = (
  refund: Refund.Refund,
  options?: RefundDocOptions,
): ReadonlyArray<Doc> => {
  const footerDocs = Array.map(options?.footerLines ?? [], (footerLine) => line(footerLine));
  const docs: Array<Doc> = [];

  if (refund.payoutKind !== undefined) {
    docs.push(keyValue("Payout", refund.payoutKind));
  }

  if (footerDocs.length > 0) {
    docs.push(rule("="), ...footerDocs);
  }

  if (options?.openCashDrawer === true) {
    docs.push(openDrawer(0));
  }

  if (options?.cutMode !== undefined) {
    docs.push(cut(options.cutMode));
  }

  return docs;
};

export const fromRefund = (
  refund: Refund.Refund,
  originalReceipt?: Model.ReceiptSnapshot,
  options?: RefundDocOptions,
): Doc => {
  const locale = options?.locale ?? defaultLocale;

  const lineDocs = Array.flatMap(refund.lines, (refundLine) =>
    refundLineDocs(refundLine, locale, originalReceipt),
  );

  const docs: Array<Doc> = [
    ...refundHeaderDocs(options),
    ...refundReferenceDocs(options),
    ...lineDocs,
    rule("-"),
    keyValue("Total", formatMoney(refund.amount, locale)),
    ...refundFooterDocs(refund, options),
  ];

  return vsep(docs);
};

const formatRate = (rate: number): string => {
  const percent = rate * 100;

  if (Number.isInteger(percent)) {
    return `${percent}%`;
  }

  return `${percent.toFixed(2)}%`;
};

export const fromShiftReport = (
  summary: ShiftReport.ShiftSummary,
  options?: ShiftReportDocOptions,
): Doc => {
  const locale = options?.locale ?? defaultLocale;
  const title = options?.title ?? "Shift Report";

  const docs: Array<Doc> = [
    center(bold(doubleSize(line(title)))),
    rule("="),
    keyValue("Receipt count", summary.receiptCount.toString()),
  ];

  docs.push(...totalsDocs(summary.receiptTotals, locale));
  docs.push(
    rule("-"),
    keyValue("Settlement count", summary.settlementCount.toString()),
    keyValue("Amount paid", formatMoney(summary.settlementAmountPaid, locale)),
    keyValue("Change due", formatMoney(summary.settlementChangeDue, locale)),
    keyValue("Balance due", formatMoney(summary.settlementBalanceDue, locale)),
  );

  if (!Money.isZero(summary.settlementCashRoundingDelta)) {
    docs.push(keyValue("Cash rounding", formatMoney(summary.settlementCashRoundingDelta, locale)));
  }

  docs.push(
    keyValue("Refund count", summary.refundCount.toString()),
    keyValue("Refund total", formatMoney(summary.refundTotal, locale)),
  );

  if (!Money.isZero(summary.nonCashRefunded)) {
    docs.push(keyValue("Non-cash refunded", formatMoney(summary.nonCashRefunded, locale)));
  }

  if (summary.taxTotals.length > 0) {
    docs.push(rule("-"), line("Tax totals"));
    docs.push(
      ...Array.map(summary.taxTotals, (taxTotal) =>
        keyValue(
          `${taxTotal.rateId} (${formatRate(taxTotal.rate)})`,
          formatMoney(taxTotal.amount, locale),
        ),
      ),
    );
  }

  if (summary.tenderTotals.length > 0) {
    docs.push(rule("-"), line("Tender totals"));
    docs.push(
      ...Array.map(summary.tenderTotals, (tenderTotal) =>
        keyValue(tenderKindLabel(tenderTotal.kind), formatMoney(tenderTotal.amount, locale)),
      ),
    );
  }

  docs.push(
    rule("-"),
    line("Cash drawer"),
    keyValue("Opening float", formatMoney(summary.openingFloat, locale)),
    keyValue("Cash received", formatMoney(summary.cashReceived, locale)),
    keyValue("Cash change", formatMoney(summary.cashChange, locale)),
    keyValue("Cash refunded", formatMoney(summary.cashRefunded, locale)),
    keyValue("Pay-ins", formatMoney(summary.payIns, locale)),
    keyValue("Pay-outs", formatMoney(summary.payOuts, locale)),
    keyValue("Cash drops", formatMoney(summary.cashDrops, locale)),
    keyValue("Expected cash drawer", formatMoney(summary.expectedCashDrawer, locale)),
    keyValue("Counted cash", formatMoney(summary.countedCash, locale)),
    keyValue("Over/short", formatMoney(summary.overShortVariance, locale)),
  );

  if (options?.cutMode !== undefined) {
    docs.push(cut(options.cutMode));
  }

  return vsep(docs);
};
