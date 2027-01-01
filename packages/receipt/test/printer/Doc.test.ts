// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import assert from "node:assert/strict";
import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Model from "../../src/Model.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Format from "../../src/money/Format.ts";
import * as Money from "../../src/money/Money.ts";
import * as Doc from "../../src/printer/Doc.ts";
import * as EscPos from "../../src/printer/EscPos.ts";
import * as StarPrnt from "../../src/printer/StarPrnt.ts";
import * as Svg from "../../src/printer/Svg.ts";
import * as Text from "../../src/printer/Text.ts";
import * as Refund from "../../src/Refund.ts";
import * as ShiftReport from "../../src/ShiftReport.ts";
import * as Tender from "../../src/Tender.ts";

const makeUsd = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const makeQuantity = (numerator: bigint): Model.LineItem["quantity"] =>
  Effect.runSync(
    Schema.decodeEffect(Model.LineItem.fields.quantity)({
      unit: {
        dimension: "Count",
        symbol: "each",
        factor: { numerator: 1n, denominator: 1n },
      },
      value: { numerator, denominator: 1n },
    }),
  );

const makeModifier = (): Model.Modifier =>
  Model.Modifier.make({
    id: "mod-cheese",
    name: "Aged cheddar",
    unitPrice: makeUsd(200n),
    quantity: makeQuantity(1n),
  });

const makeLines = (): ReadonlyArray<Model.LineItem> => [
  Model.LineItem.make({
    id: "line-burger",
    name: "Cheeseburger",
    quantity: makeQuantity(2n),
    unitPrice: makeUsd(1850n),
    modifiers: [makeModifier()],
    seat: "1",
    course: "mains",
  }),
  Model.LineItem.make({
    id: "line-wine",
    name: "House red wine",
    quantity: makeQuantity(1n),
    unitPrice: makeUsd(1400n),
    modifiers: [],
    seat: "1",
    course: "drinks",
  }),
  Model.LineItem.make({
    id: "line-cheesecake",
    name: "Cheesecake",
    quantity: makeQuantity(1n),
    unitPrice: makeUsd(900n),
    modifiers: [],
    seat: "2",
    course: "dessert",
  }),
  Model.LineItem.make({
    id: "line-fries",
    name: "Truffle fries",
    quantity: makeQuantity(1n),
    unitPrice: makeUsd(950n),
    modifiers: [],
    seat: "2",
    course: "mains",
  }),
];

const makeTotals = (): Model.Totals =>
  Model.Totals.make({
    gross: makeUsd(6950n),
    discounts: makeUsd(280n),
    fees: makeUsd(437n),
    tax: makeUsd(780n),
    rounding: makeUsd(-1n),
    tip: makeUsd(978n),
    grandTotal: makeUsd(8864n),
  });

const makeReceipt = (): Model.ReceiptSnapshot =>
  Model.ReceiptSnapshot.make({
    currency: USD,
    lines: makeLines(),
    adjustments: [
      Model.Adjustment.make({
        id: "adj-wine",
        label: "Happy hour wine",
        amount: makeUsd(280n),
        lineId: "line-wine",
      }),
    ],
    taxLines: [
      Model.TaxLine.make({
        id: "tax-hst",
        name: "HST",
        rate: 0.13,
        base: makeUsd(6000n),
        amount: makeUsd(780n),
        included: false,
      }),
    ],
    fees: [
      Model.FeeLine.make({
        id: "fee-service",
        name: "Service charge",
        amount: makeUsd(437n),
        isTaxable: true,
        isDiscountable: false,
      }),
    ],
    tips: [Model.TipLine.make({ id: "tip-1", amount: makeUsd(978n) })],
    rounding: [Model.RoundingLine.make({ id: "rounding-1", amount: makeUsd(-1n) })],
    totals: makeTotals(),
  });

const makeSettlement = (): Tender.Settlement =>
  Tender.Settlement.make({
    currency: USD,
    tenders: [
      Tender.Card.make({ id: "card-1", amount: makeUsd(3000n), reference: "AUTH-42" }),
      Tender.Cash.make({ id: "cash-1", amount: makeUsd(5864n) }),
    ],
    totals: makeTotals(),
    amountPaid: makeUsd(8864n),
    balanceDue: makeUsd(0n),
    changeDue: makeUsd(0n),
    cashRoundingDelta: makeUsd(0n),
    rounding: [],
  });

const makeExternalSettlement = (): Tender.Settlement =>
  Tender.Settlement.make({
    currency: USD,
    tenders: [
      Tender.External.make({
        id: "external-qr",
        method: "lanka-qr",
        amount: makeUsd(3000n),
        label: "Lanka QR",
        reference: "QR-42",
      }),
      Tender.External.make({
        id: "external-upi",
        method: "upi",
        amount: makeUsd(5864n),
      }),
    ],
    totals: makeTotals(),
    amountPaid: makeUsd(8864n),
    balanceDue: makeUsd(0n),
    changeDue: makeUsd(0n),
    cashRoundingDelta: makeUsd(0n),
    rounding: [],
  });

const toJson = (document: Doc.Doc) =>
  Schema.encodeEffect(Schema.fromJsonString(Doc.DocSchema))(document);

const roundTrip = (document: Doc.Doc) =>
  Effect.gen(function* () {
    const json = yield* toJson(document);
    const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(Doc.DocSchema))(json);

    expect(decoded).toEqual(document);

    return decoded;
  });

const collect = (document: Doc.Doc): ReadonlyArray<Doc.Doc> => {
  if (Predicate.isTagged(document, "Concat")) {
    return Array.appendAll([document], Array.flatMap(document.docs, collect));
  }

  if (Predicate.isTagged(document, "Align")) {
    return Array.appendAll([document], collect(document.doc));
  }

  if (Predicate.isTagged(document, "Style")) {
    return Array.appendAll([document], collect(document.doc));
  }

  return [document];
};

const textValues = (document: Doc.Doc): ReadonlyArray<string> =>
  Array.flatMap(collect(document), (node) => {
    if (Predicate.isTagged(node, "Text")) {
      return [node.value];
    }

    if (Predicate.isTagged(node, "Line")) {
      return [node.value];
    }

    if (Predicate.isTagged(node, "Columns")) {
      return Array.map(node.columns, (column) => column.text);
    }

    if (Predicate.isTagged(node, "Rule")) {
      return [node.char];
    }

    return [];
  });

const lineValues = (document: Doc.Doc): ReadonlyArray<string> =>
  Array.flatMap(collect(document), (node) => {
    if (Predicate.isTagged(node, "Line")) {
      return [node.value];
    }

    return [];
  });

const tagsOf = (document: Doc.Doc): ReadonlyArray<string> =>
  Array.map(collect(document), (node) => node._tag);

const expectText = (document: Doc.Doc, value: string): void => {
  assert(Predicate.isTagged(document, "Text"));
  expect(document.value).toBe(value);
};

const expectLine = (document: Doc.Doc, value: string): void => {
  assert(Predicate.isTagged(document, "Line"));
  expect(document.value).toBe(value);
};

describe("Doc combinators", () => {
  it("constructs primitive and layout nodes", () => {
    expect(Doc.empty._tag).toBe("Empty");
    expectText(Doc.text("hello"), "hello");
    expectLine(Doc.line("world"), "world");

    const columns = Doc.columns([
      { text: "Left", align: "left" },
      { text: "Right", align: "right", width: 10 },
    ]);

    assert(Predicate.isTagged(columns, "Columns"));
    expect(columns.columns).toEqual([
      { text: "Left", align: "left" },
      { text: "Right", align: "right", width: 10 },
    ]);

    const keyValue = Doc.keyValue("Total", "$10.00");
    assert(Predicate.isTagged(keyValue, "Columns"));
    expect(keyValue.columns).toEqual([
      { text: "Total", align: "left" },
      { text: "$10.00", align: "right" },
    ]);

    const defaultRule = Doc.rule();
    assert(Predicate.isTagged(defaultRule, "Rule"));
    expect(defaultRule.char).toBe("-");

    const customRule = Doc.rule("=");
    assert(Predicate.isTagged(customRule, "Rule"));
    expect(customRule.char).toBe("=");

    const defaultFeed = Doc.feed();
    assert(Predicate.isTagged(defaultFeed, "Feed"));
    expect(defaultFeed.lines).toBe(1);

    const customFeed = Doc.feed(3);
    assert(Predicate.isTagged(customFeed, "Feed"));
    expect(customFeed.lines).toBe(3);

    const vertical = Doc.vsep([Doc.line("a"), Doc.line("b")]);
    assert(Predicate.isTagged(vertical, "Concat"));
    expect(vertical.docs.length).toBe(2);
  });

  it("supports data-first and data-last alignment and style combinators", () => {
    const centered = Doc.center(Doc.line("middle"));
    assert(Predicate.isTagged(centered, "Align"));
    expect(centered.align).toBe("center");
    expect(centered.doc._tag).toBe("Line");

    const rightDataFirst = Doc.align(Doc.line("edge"), "right");
    assert(Predicate.isTagged(rightDataFirst, "Align"));
    expect(rightDataFirst.align).toBe("right");

    const leftDataLast = Doc.align("left")(Doc.line("start"));
    assert(Predicate.isTagged(leftDataLast, "Align"));
    expect(leftDataLast.align).toBe("left");

    const styled = Doc.style(Doc.line("styled"), { bold: true, invert: true });
    assert(Predicate.isTagged(styled, "Style"));
    expect(styled.style).toEqual({ bold: true, invert: true });

    const pipedStyle = Doc.style({ underline: true })(Doc.line("underlined"));
    assert(Predicate.isTagged(pipedStyle, "Style"));
    expect(pipedStyle.style).toEqual({ underline: true });

    const bold = Doc.bold(Doc.line("bold"));
    assert(Predicate.isTagged(bold, "Style"));
    expect(bold.style).toEqual({ bold: true });

    const underline = Doc.underline(Doc.line("underline"));
    assert(Predicate.isTagged(underline, "Style"));
    expect(underline.style).toEqual({ underline: true });

    const doubleSize = Doc.doubleSize(Doc.line("large"));
    assert(Predicate.isTagged(doubleSize, "Style"));
    expect(doubleSize.style).toEqual({ width: 2, height: 2 });
  });

  it("constructs conditional and hardware nodes", () => {
    expect(Doc.when(true, Doc.text("included"))._tag).toBe("Text");
    expect(Doc.when(false, Doc.text("excluded"))._tag).toBe("Empty");

    const barcode = Doc.barcode("123456789012", {
      symbology: "ean13",
      height: 60,
      showText: true,
    });

    assert(Predicate.isTagged(barcode, "Barcode"));
    expect(barcode.data).toBe("123456789012");
    expect(barcode.options).toEqual({
      symbology: "ean13",
      height: 60,
      showText: true,
    });

    const defaultQr = Doc.qrCode("https://example.com/r/1");
    assert(Predicate.isTagged(defaultQr, "QrCode"));
    expect(defaultQr.data).toBe("https://example.com/r/1");
    expect(defaultQr.options).toEqual({});

    const sizedQr = Doc.qrCode("https://example.com/r/2", {
      size: 6,
      errorCorrection: "H",
    });

    assert(Predicate.isTagged(sizedQr, "QrCode"));
    expect(sizedQr.options).toEqual({ size: 6, errorCorrection: "H" });

    const raster = Doc.rasterImage({
      width: 2,
      height: 2,
      pixels: [1, 0, 0, 1],
    });

    assert(Predicate.isTagged(raster, "RasterImage"));
    expect(raster.image).toEqual({ width: 2, height: 2, pixels: [1, 0, 0, 1] });

    const defaultCut = Doc.cut();
    assert(Predicate.isTagged(defaultCut, "Cut"));
    expect(defaultCut.mode).toBe("full");

    const partialCut = Doc.cut("partial");
    assert(Predicate.isTagged(partialCut, "Cut"));
    expect(partialCut.mode).toBe("partial");

    const defaultDrawer = Doc.openDrawer();
    assert(Predicate.isTagged(defaultDrawer, "CashDrawerPulse"));
    expect(defaultDrawer.pin).toBe(0);

    const pinOneDrawer = Doc.openDrawer(1);
    assert(Predicate.isTagged(pinOneDrawer, "CashDrawerPulse"));
    expect(pinOneDrawer.pin).toBe(1);

    const defaultBeep = Doc.beep();
    assert(Predicate.isTagged(defaultBeep, "Beep"));
    expect(defaultBeep.count).toBe(1);

    const tripleBeep = Doc.beep(3);
    assert(Predicate.isTagged(tripleBeep, "Beep"));
    expect(tripleBeep.count).toBe(3);
  });

  it.effect("round-trips every Doc node through Schema and JSON", () =>
    Effect.gen(function* () {
      const document = Doc.vsep([
        Doc.empty,
        Doc.text("raw"),
        Doc.line("line"),
        Doc.keyValue("label", "value"),
        Doc.rule("="),
        Doc.feed(2),
        Doc.center(Doc.line("centered")),
        Doc.bold(Doc.underline(Doc.line("styled"))),
        Doc.barcode("123456789012", { symbology: "ean13", showText: true }),
        Doc.qrCode("https://example.com/r/3", { size: 5, errorCorrection: "M" }),
        Doc.rasterImage({ width: 2, height: 1, pixels: [1, 0] }),
        Doc.cut("partial"),
        Doc.openDrawer(1),
        Doc.beep(2),
      ]);

      const decoded = yield* roundTrip(document);

      expect(tagsOf(decoded)).toContain("RasterImage");
      expect(tagsOf(decoded)).toContain("CashDrawerPulse");
    }),
  );
});

describe("Doc mappers", () => {
  it.effect("maps a receipt with settlement, header, footer, QR, cut, and drawer pulse", () =>
    Effect.gen(function* () {
      const document = Doc.fromReceipt(makeReceipt(), makeSettlement(), {
        locale: "en-US",
        headerLines: ["Bistro", "Table 4"],
        footerLines: ["Thank you"],
        qrData: "https://example.com/r/42",
        cutMode: "partial",
        openCashDrawer: true,
      });

      const decoded = yield* roundTrip(document);
      const nodes = collect(decoded);
      const values = textValues(decoded);
      const tags = tagsOf(decoded);

      expect(values).toContain("Bistro");
      expect(values).toContain("Table 4");
      expect(values).toContain("Cheeseburger");
      expect(values).toContain("  + Aged cheddar");
      expect(values).toContain("Happy hour wine");
      expect(values).toContain("Service charge");
      expect(values).toContain("HST");
      expect(values).toContain("Tip");
      expect(values).toContain("Rounding");
      expect(values).toContain("Gross");
      expect(values).toContain("Total");
      expect(values).toContain("Card AUTH-42");
      expect(values).toContain("Paid");
      expect(values).toContain("Thank you");
      expect(tags).toContain("QrCode");
      expect(tags).toContain("Cut");
      expect(tags).toContain("CashDrawerPulse");

      const qrNode = Array.findFirst(nodes, (node) => Predicate.isTagged(node, "QrCode"));
      assert(Option.isSome(qrNode));
      expect(qrNode.value.data).toBe("https://example.com/r/42");

      const cutNode = Array.findFirst(nodes, (node) => Predicate.isTagged(node, "Cut"));
      assert(Option.isSome(cutNode));
      expect(cutNode.value.mode).toBe("partial");

      const drawerNode = Array.findFirst(nodes, (node) =>
        Predicate.isTagged(node, "CashDrawerPulse"),
      );

      assert(Option.isSome(drawerNode));
      expect(drawerNode.value.pin).toBe(0);
    }),
  );

  it.effect("maps a minimal receipt without optional hardware nodes", () =>
    Effect.gen(function* () {
      const document = Doc.fromReceipt(makeReceipt());
      const decoded = yield* roundTrip(document);
      const tags = tagsOf(decoded);

      expect(tags).not.toContain("QrCode");
      expect(tags).not.toContain("Cut");
      expect(tags).not.toContain("CashDrawerPulse");
    }),
  );

  it.effect("groups kitchen tickets by seat and course and omits prices", () =>
    Effect.gen(function* () {
      const document = Doc.fromKitchenTicket(makeReceipt(), {
        station: "Grill",
        orderId: "Order-42",
        table: "4",
        cutMode: "full",
      });

      const decoded = yield* roundTrip(document);
      const values = lineValues(decoded);
      const json = yield* toJson(decoded);

      expect(values).toEqual([
        "KITCHEN TICKET - Grill",
        "Order: Order-42",
        "Table: 4",
        "Seat: 1",
        "Course: mains",
        "2 x Cheeseburger",
        "  + 1 x Aged cheddar",
        "Course: drinks",
        "1 x House red wine",
        "Seat: 2",
        "Course: dessert",
        "1 x Cheesecake",
        "Course: mains",
        "1 x Truffle fries",
      ]);
      expect(tagsOf(decoded)).toContain("Cut");
      expect(json).not.toContain("$");
      expect(json).not.toContain("18.50");
      expect(json).not.toContain("unitPrice");
    }),
  );

  it.effect("filters kitchen tickets by course", () =>
    Effect.gen(function* () {
      const document = Doc.fromKitchenTicket(makeReceipt(), {
        courseFilter: ["mains"],
      });

      const decoded = yield* roundTrip(document);
      const values = lineValues(decoded);

      expect(values).toEqual([
        "KITCHEN TICKET",
        "Seat: 1",
        "Course: mains",
        "2 x Cheeseburger",
        "  + 1 x Aged cheddar",
        "Seat: 2",
        "Course: mains",
        "1 x Truffle fries",
      ]);
      expect(values).not.toContain("1 x House red wine");
      expect(values).not.toContain("1 x Cheesecake");
      expect(values).not.toContain("Course: dessert");
    }),
  );

  it.effect("maps a shift summary into a serializable report", () =>
    Effect.gen(function* () {
      const receipt = makeReceipt();
      const settlement = makeSettlement();

      const summary = yield* ShiftReport.summarize(
        ShiftReport.ShiftInput.make({
          currency: USD,
          receipts: [receipt],
          settlements: [settlement],
          refunds: [],
          drawerEvents: [
            ShiftReport.OpeningFloat.make({ id: "open-1", amount: makeUsd(10000n) }),
            ShiftReport.PayIn.make({ id: "pay-in-1", amount: makeUsd(500n) }),
            ShiftReport.PayOut.make({ id: "pay-out-1", amount: makeUsd(200n) }),
            ShiftReport.CashDrop.make({ id: "drop-1", amount: makeUsd(1000n) }),
          ],
          countedCash: makeUsd(14000n),
        }),
      );

      const document = Doc.fromShiftReport(summary, {
        title: "Closing Report",
        locale: "en-US",
        cutMode: "partial",
      });

      const decoded = yield* roundTrip(document);
      const values = textValues(decoded);
      const tags = tagsOf(decoded);

      expect(values).toContain("Closing Report");
      expect(values).toContain("Receipt count");
      expect(values).toContain("1");
      expect(values).toContain("Tax totals");
      expect(values).toContain("tax-hst (13%)");
      expect(values).toContain("Tender totals");
      expect(values).toContain("Cash");
      expect(values).toContain("Cash drawer");
      expect(values).toContain("Opening float");
      expect(values).toContain("Expected cash drawer");
      expect(values).toContain("Over/short");
      expect(values).not.toContain("Non-cash refunded");
      expect(tags).toContain("Cut");
    }),
  );

  it.effect("renders external tender labels and references", () =>
    Effect.gen(function* () {
      const document = Doc.fromReceipt(makeReceipt(), makeExternalSettlement());
      const decoded = yield* roundTrip(document);
      const values = textValues(decoded);

      expect(values).toContain("Lanka QR QR-42");
      expect(values).toContain("upi");
    }),
  );

  it.effect("labels external tender kinds and non-cash refunds in shift reports", () =>
    Effect.gen(function* () {
      const summary = yield* ShiftReport.summarize(
        ShiftReport.ShiftInput.make({
          currency: USD,
          receipts: [makeReceipt()],
          settlements: [makeExternalSettlement()],
          refunds: [
            Refund.Refund.make({
              id: "refund-card",
              lines: [],
              amount: makeUsd(3000n),
              payoutKind: "card",
            }),
          ],
          drawerEvents: [],
          countedCash: makeUsd(0n),
        }),
      );

      const document = Doc.fromShiftReport(summary, { locale: "en-US" });
      const decoded = yield* roundTrip(document);
      const values = textValues(decoded);

      expect(values).toContain("lanka-qr");
      expect(values).toContain("upi");
      expect(values).toContain("Non-cash refunded");
      expect(values).toContain("$30.00");
    }),
  );

  it.effect("renders a refund slip and encodes cleanly across previews and encoders", () =>
    Effect.gen(function* () {
      const refund = yield* Refund.byQuantities(
        makeReceipt(),
        [
          { lineId: "line-burger", quantity: makeQuantity(1n) },
          { lineId: "line-wine", quantity: makeQuantity(1n) },
        ],
        { id: "refund-1", payoutKind: "lanka-qr" },
      );

      const document = Doc.fromRefund(refund, makeReceipt(), {
        title: "CREDIT NOTE",
        locale: "en-US",
        headerLines: ["Bistro"],
        footerLines: ["Keep this slip"],
        originalReceiptNumber: "R-1001",
        reason: "Customer return",
        cutMode: "partial",
        openCashDrawer: true,
      });

      const decoded = yield* roundTrip(document);
      const values = textValues(decoded);
      const tags = tagsOf(decoded);

      expect(values).toContain("Bistro");
      expect(values).toContain("CREDIT NOTE");
      expect(values).toContain("Original receipt");
      expect(values).toContain("R-1001");
      expect(values).toContain("Reason");
      expect(values).toContain("Customer return");
      expect(values).toContain("Cheeseburger");
      expect(values).toContain("House red wine");
      expect(Array.some(values, (value) => Str.includes(value, "1 each"))).toBe(true);
      expect(values).toContain("Discounts");
      expect(values).toContain("Tax");
      expect(values).toContain("Total");
      expect(values).toContain(Format.format(refund.amount, "en-US"));
      expect(values).toContain("Payout");
      expect(values).toContain("lanka-qr");
      expect(values).toContain("Keep this slip");
      expect(tags).toContain("Cut");
      expect(tags).toContain("CashDrawerPulse");

      const escpos = yield* EscPos.encode(decoded);
      const starprnt = yield* StarPrnt.encode(decoded);
      expect(escpos.length).toBeGreaterThan(0);
      expect(starprnt.length).toBeGreaterThan(0);

      const text = Text.render(decoded);
      expect(text).toContain("CREDIT NOTE");
      expect(text).toContain("Cheeseburger");
      expect(text).toContain("Total");

      const svg = Svg.render(decoded);
      expect(Str.startsWith(svg, "<svg ")).toBe(true);
      expect(Str.endsWith(svg, "</svg>")).toBe(true);
      expect(svg).toContain("CREDIT NOTE");
      expect(svg).toContain("Cheeseburger");
    }),
  );

  it.effect("defaults refund title and omits optional sections", () =>
    Effect.gen(function* () {
      const refund = yield* Refund.line(makeReceipt(), "line-cheesecake", { id: "refund-2" });

      const decoded = yield* roundTrip(Doc.fromRefund(refund));
      const values = textValues(decoded);
      const tags = tagsOf(decoded);

      expect(values).toContain("REFUND");
      expect(values).toContain("line-cheesecake");
      expect(values).not.toContain("Payout");
      expect(values).not.toContain("Original receipt");
      expect(values).not.toContain("Reason");
      expect(tags).not.toContain("Cut");
      expect(tags).not.toContain("CashDrawerPulse");
    }),
  );
});
