import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Array from "effect/Array";
import * as Str from "effect/String";
import * as CheckDigit from "../../src/barcode/CheckDigit.ts";
import * as Doc from "../../src/printer/Doc.ts";
import * as Svg from "../../src/printer/Svg.ts";
import * as Text from "../../src/printer/Text.ts";

const widths: ReadonlyArray<number> = [1, 7, 16, 32, 42, 48];

const fullDocument = (): Doc.Doc =>
  Doc.vsep([
    Doc.empty,
    Doc.text("inline text"),
    Doc.line("A line long enough to wrap across several columns when width is small"),
    Doc.keyValue("Subtotal", "$12.00"),
    Doc.columns([
      { text: "Left", align: "left", width: 12 },
      { text: "Center", align: "center" },
      { text: "Right", align: "right", width: 10 },
    ]),
    Doc.rule("="),
    Doc.feed(2),
    Doc.center(Doc.line("Centered")),
    Doc.right(Doc.line("Aligned right")),
    Doc.bold(Doc.underline(Doc.line("Styled"))),
    Doc.doubleSize(Doc.line("Double")),
    Doc.style(Doc.line("Invert"), { invert: true }),
    Doc.vsep([Doc.line("Nested one"), Doc.line("Nested two")]),
    Doc.barcode("1234567890128", { symbology: "ean13", height: 40, showText: true }),
    Doc.qrCode("https://example.com/r/42", { size: 4, errorCorrection: "M" }),
    Doc.rasterImage({ width: 2, height: 2, pixels: [1, 0, 0, 1] }),
    Doc.cut("partial"),
    Doc.openDrawer(1),
    Doc.beep(2),
  ]);

const generatedDocuments = (): ReadonlyArray<Doc.Doc> =>
  Array.map([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], (seed) => {
    const longWord = Str.repeat("x", 10 + seed * 3);
    const markerData = `DATA-${seed}-${Str.repeat("y", seed + 4)}`;
    const upcPayload = Str.padStart(`${seed + 1}`, 11, "0");

    const barcodeDocument =
      seed % 2 === 0
        ? Doc.barcode(markerData, { symbology: "code128" })
        : Doc.barcode(CheckDigit.ensureGtinCheckDigit(upcPayload), { symbology: "upca" });

    return Doc.vsep([
      Doc.line(`${seed}: ${longWord} trailing text with spaces and <xml> & "quotes"`),
      Doc.columns([
        {
          text: `Item ${seed} ${longWord}`,
          align: seed % 2 === 0 ? "left" : "center",
        },
        { text: `$${seed}.00`, align: "right", width: 8 + (seed % 5) },
      ]),
      Doc.rule(seed % 2 === 0 ? "=" : "*="),
      Doc.center(Doc.bold(Doc.line(`centered ${longWord}`))),
      Doc.feed(seed % 3),
      barcodeDocument,
      Doc.qrCode(`https://example.com/${markerData}`, { size: 2 + (seed % 4) }),
      Doc.rasterImage({ width: seed + 1, height: seed + 2, pixels: [1, 0] }),
      seed % 3 === 0 ? Doc.cut("full") : Doc.empty,
      seed % 2 === 0 ? Doc.openDrawer(0) : Doc.beep(seed),
    ]);
  });

const expectWidthInvariant = (document: Doc.Doc, width: number): void => {
  const lines = Text.renderLines(document, { width });

  for (const line of lines) {
    expect(line.length).toBeLessThanOrEqual(width);
    expect(Str.includes(line, "\n")).toBe(false);
    expect(Str.includes(line, "\r")).toBe(false);
  }

  expect(Text.render(document, { width })).toBe(Array.join(lines, "\n"));
};

const assertXmlStructure = (svg: string): void => {
  expect(Str.startsWith(svg, "<svg ")).toBe(true);
  expect(Str.endsWith(svg, "</svg>")).toBe(true);
  expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(svg).toMatch(/width="[0-9]+(?:\.[0-9]+)?"/u);
  expect(svg).toMatch(/height="[0-9]+(?:\.[0-9]+)?"/u);
  expect(svg).toMatch(/viewBox="0 0 [0-9.]+ [0-9.]+"/u);
  expect(svg).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;|#[0-9]+;|#x[0-9a-fA-F]+;)/u);

  const openSvg = Str.split(svg, "<svg ").length - 1;
  const closeSvg = Str.split(svg, "</svg>").length - 1;
  const openGroup = Str.split(svg, "<g ").length - 1;
  const closeGroup = Str.split(svg, "</g>").length - 1;
  const openText = Str.split(svg, "<text ").length - 1;
  const closeText = Str.split(svg, "</text>").length - 1;

  expect(openSvg).toBe(1);
  expect(closeSvg).toBe(1);
  expect(openGroup).toBe(1);
  expect(closeGroup).toBe(1);
  expect(openText).toBe(closeText);
};

describe("Text preview", () => {
  it("renders every node type with clean preview markers", () => {
    const document = Doc.vsep([
      Doc.empty,
      Doc.text("raw text"),
      Doc.line("line text"),
      Doc.keyValue("Total", "$10.00"),
      Doc.rule("="),
      Doc.feed(1),
      Doc.center(Doc.line("middle")),
      Doc.right(Doc.line("edge")),
      Doc.bold(Doc.underline(Doc.line("styled"))),
      Doc.barcode("1234567890128", { symbology: "ean13", showText: true }),
      Doc.qrCode("https://example.com/r/1"),
      Doc.rasterImage({ width: 2, height: 2, pixels: [1, 0, 0, 1] }),
      Doc.cut("partial"),
      Doc.openDrawer(0),
      Doc.beep(2),
    ]);

    const lines = Text.renderLines(document);
    const rendered = Array.join(lines, "\n");

    expect(rendered).toContain("raw text");
    expect(rendered).toContain("line text");
    expect(rendered).toContain("Total");
    expect(rendered).toContain("$10.00");
    expect(lines).toContain(Str.repeat("=", 42));
    expect(lines).toContain("");
    expect(rendered).toContain("styled");
    expect(rendered).toContain("[Barcode ean13] 1234567890128");
    expect(rendered).toContain("[QR Code] https://example.com/r/1");
    expect(rendered).toContain("[Image 2x2]");
    expect(rendered).toContain("[Cut: partial]");
    expect(rendered).toContain("[Cash drawer pulse: pin 0]");
    expect(rendered).toContain("[Beep x2]");

    const centered = Array.filter(lines, (line) => Str.includes(line, "middle"));
    const rightAligned = Array.filter(lines, (line) => Str.includes(line, "edge"));

    expect(centered).toEqual([`${Str.repeat(" ", 18)}middle`]);
    expect(rightAligned).toEqual([`${Str.repeat(" ", 38)}edge`]);
  });

  it("aligns columns and rules within the requested width", () => {
    const width = 24;

    const document = Doc.vsep([
      Doc.keyValue("Total", "$12.00"),
      Doc.columns([
        { text: "Left", align: "left", width: 8 },
        { text: "Mid", align: "center", width: 8 },
        { text: "Right", align: "right" },
      ]),
      Doc.rule("ab"),
      Doc.rule(""),
    ]);

    const lines = Text.renderLines(document, { width });

    expect(lines[0]).toBe(`Total${Str.repeat(" ", 13)}$12.00`);
    expect(lines[1]).toBe("Left      Mid      Right");
    expect(lines[2]).toBe("abababababababababababab");
    expect(lines[3]).toBe(Str.repeat("-", 24));
    expect(Array.every(lines, (line) => line.length <= width)).toBe(true);
  });

  it("wraps text on words and preserves hard line breaks", () => {
    const lines = Text.renderLines(Doc.line("alpha beta gamma\nsecond line\n\nlast"), {
      width: 10,
    });

    expect(lines).toEqual(["alpha beta", "gamma", "second", "line", "", "last"]);
    expect(Text.renderLines(Doc.text(""), { width: 10 })).toEqual([""]);
    expect(Text.renderLines(Doc.empty)).toEqual([]);
    expect(Text.renderLines(Doc.line(Str.repeat("x", 25)), { width: 10 })).toEqual([
      "xxxxxxxxxx",
      "xxxxxxxxxx",
      "xxxxx",
    ]);
    expect(Text.renderLines(Doc.columns([]), { width: 10 })).toEqual([]);
  });

  it("defaults to 42 columns and falls back on invalid widths", () => {
    const document = Doc.line(Str.repeat("x", 80));
    const lines = Text.renderLines(document);

    expect(lines).toEqual([Str.repeat("x", 42), Str.repeat("x", 38)]);
    expect(Text.renderLines(document, { width: 0 })).toEqual(lines);
    expect(Text.renderLines(document, { width: -5 })).toEqual(lines);
    expect(Text.renderLines(document, { width: Number.NaN })).toEqual(lines);
    expect(Text.renderLines(document, { width: Number.POSITIVE_INFINITY })).toEqual(lines);
    expect(Text.render(document)).toBe(Array.join(lines, "\n"));
  });

  it("keeps every generated document line within the requested width", () => {
    const documents = [fullDocument(), ...generatedDocuments()];

    for (const width of widths) {
      for (const document of documents) {
        expectWidthInvariant(document, width);
      }
    }
  });

  it("handles tiny widths, zero feeds, and malformed rule glyphs", () => {
    const document = Doc.vsep([
      Doc.feed(0),
      Doc.feed(-3),
      Doc.rule("\n"),
      Doc.beep(-2),
      Doc.columns([
        { text: "A", align: "center" },
        { text: "B", align: "right" },
      ]),
    ]);

    expectWidthInvariant(document, 1);
    expect(Text.renderLines(Doc.beep(-2))).toEqual(["[Beep x0]"]);
  });

  it("renders unicode half-block QR previews when qrMode is unicode", () => {
    const document = Doc.qrCode("HELLO");
    const placeholder = Text.render(document);

    expect(placeholder).toContain("[QR Code] HELLO");

    const lines = Text.renderLines(document, { width: 42, qrMode: "unicode" });
    const rendered = Text.render(document, { width: 42, qrMode: "unicode" });

    expect(rendered).not.toContain("[QR Code]");
    expect(rendered).toMatch(/[█▀▄]/u);
    expect(lines.length).toBeGreaterThan(0);

    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(42);
    }
  });

  it("falls back to the QR placeholder when unicode rendering cannot encode", () => {
    const huge = Str.repeat("x", 5000);
    const rendered = Text.render(Doc.qrCode(huge), { qrMode: "unicode", width: 42 });

    expect(rendered).toContain("[QR Code]");
  });
});

describe("Svg preview", () => {
  it("renders a standalone thermal-paper SVG with escaped dynamic content", () => {
    const document = Doc.vsep([
      Doc.line(`<tag> & "double" 'single'`),
      Doc.keyValue("A&B", `"<right>"`),
      Doc.rule("<>"),
      Doc.center(Doc.bold(Doc.line("5 < 6 & 7 > 2"))),
      Doc.barcode(`data<&>"'`, { symbology: "code128" }),
      Doc.qrCode("https://example.com/?a=1&b=<2>"),
    ]);

    const svg = Svg.render(document, { width: 360 });

    assertXmlStructure(svg);
    expect(svg).toContain("&lt;tag&gt; &amp; &quot;double&quot; &apos;single&apos;");
    expect(svg).toContain("A&amp;B");
    expect(svg).toContain("&quot;&lt;right&gt;&quot;");
    expect(svg).toContain("&lt;&gt;");
    expect(svg).toContain("5 &lt; 6 &amp; 7 &gt; 2");
    expect(svg).toContain("data&lt;&amp;&gt;&quot;&apos;");
    expect(svg).not.toContain("[Barcode");
    expect(svg).not.toContain("[QR Code]");
    expect(svg).not.toContain("<2>");
    expect(Str.split(svg, "<path ").length - 1).toBeGreaterThanOrEqual(2);
    expect(svg).not.toContain("<tag>");
    expect(svg).not.toContain("<right>");
    expect(svg).not.toContain("5 < 6");
  });

  it("renders every node type and reflects width, font size, and padding options", () => {
    const svg = Svg.render(fullDocument(), { width: 360, fontSize: 14, padding: 12 });

    assertXmlStructure(svg);
    expect(svg).toContain('width="360"');
    expect(svg).toContain('font-size="14"');
    expect(svg).toContain('<text x="12"');
    expect(svg).toContain("inline text");
    expect(svg).toContain("Subtotal");
    expect(svg).toContain("$12.00");
    expect(svg).toContain("Centered");
    expect(svg).toContain("Aligned right");
    expect(svg).toContain("Styled");
    expect(svg).toContain("Double");
    expect(svg).toContain("Invert");
    expect(svg).toContain("Nested one");
    expect(svg).toContain("1234567890128");
    expect(svg).not.toContain("[Barcode");
    expect(svg).not.toContain("[QR Code]");
    expect(Str.split(svg, "<path ").length - 1).toBeGreaterThanOrEqual(2);
    expect(svg).toContain("[Image 2x2]");
    expect(svg).toContain("[Cut: partial]");
    expect(svg).toContain("[Cash drawer pulse: pin 1]");
    expect(svg).toContain("[Beep x2]");
    expect(svg).toContain(Str.repeat("=", 40));
  });

  it("renders barcode and QR nodes as SVG paths under alignment wrappers", () => {
    const barcodeSvg = Svg.render(
      Doc.center(Doc.barcode("4006381333931", { symbology: "ean13", showText: true })),
    );

    assertXmlStructure(barcodeSvg);
    expect(barcodeSvg).toContain('<path d="');
    expect(barcodeSvg).toContain("4006381333931");
    expect(barcodeSvg).not.toContain("[Barcode");

    const hiddenTextSvg = Svg.render(
      Doc.barcode("CODE-128", { symbology: "code128", showText: false }),
    );

    assertXmlStructure(hiddenTextSvg);
    expect(hiddenTextSvg).toContain('<path d="');
    expect(hiddenTextSvg).not.toContain("CODE-128");

    const qrSvg = Svg.render(Doc.right(Doc.qrCode("HELLO")));

    assertXmlStructure(qrSvg);
    expect(qrSvg).toContain('<path d="');
    expect(qrSvg).not.toContain("[QR Code]");
  });

  it("renders barcode labels above and on both sides", () => {
    const above = Svg.render(
      Doc.barcode("4006381333931", {
        symbology: "ean13",
        textPosition: "above",
      }),
    );

    assertXmlStructure(above);
    expect(above).toMatch(/4006381333931[\s\S]*<path/u);

    const both = Svg.render(
      Doc.barcode("4006381333931", {
        symbology: "ean13",
        textPosition: "both",
      }),
    );

    assertXmlStructure(both);
    expect(Str.split(both, "4006381333931").length - 1).toBe(2);

    const off = Svg.render(
      Doc.barcode("4006381333931", {
        symbology: "ean13",
        textPosition: "off",
      }),
    );

    assertXmlStructure(off);
    expect(off).not.toContain("4006381333931");
  });

  it("uses sensible defaults and handles empty documents", () => {
    const empty = Svg.render(Doc.empty);

    assertXmlStructure(empty);
    expect(empty).toContain('width="320"');
    expect(Str.split(empty, "<text ").length - 1).toBe(0);
    expect(Str.split(empty, "<rect ").length - 1).toBe(1);

    const line = Svg.render(Doc.line("Hello"));

    assertXmlStructure(line);
    expect(line).toContain(">Hello</text>");

    for (const document of [fullDocument(), ...generatedDocuments()]) {
      assertXmlStructure(Svg.render(document));
      assertXmlStructure(Svg.render(document, { width: 240, fontSize: 10, padding: 8 }));
    }
  });
});
