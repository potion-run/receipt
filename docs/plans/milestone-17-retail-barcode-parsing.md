# Plan: Retail & Supply-Chain Barcode Parsing (Milestone 17)

Handover plan for implementing GS1-128 / GS1 Digital Link parsing and variable-weight / price-embedded retail barcode decoding bridged to `@potion.run/receipt` (`units/Mass`, `money/Money`, `Model.LineItem`).

## 1. Architecture & Domain Boundaries (`oxlint.config.ts`)

Respect the existing unidirectional dependency DAG without weakening any lint rules:

- **`packages/receipt/src/barcode/Gs1.ts`** (Leaf domain — may only import `effect/*` and sibling `barcode/*`):
  - Pure GS1 Application Identifier (AI) table, GS1-128 element-string parser/builder (handling fixed-length AIs, variable-length AIs delimited by FNC1 `\x1D` / `\u00CF`, and Human-Readable Interpretation `(01)...(10)...`), and GS1 Digital Link URI parser/builder (`https://example.com/01/<gtin>/10/<lot>?17=<yymmdd>`).
  - Uses `barcode/CheckDigit` for GTIN validation (`01`, `02`) and `barcode/Code128` (`ean128: true`) for encoding back to `BitRun`.
  - Must **not** import `money`, `units`, `Model`, `presets`, `printer`, or `persistence`.
- **`packages/receipt/src/BarcodeScan.ts`** (Core domain — may import `effect/*`, `./barcode/*`, `./money/*`, `./units/*`, `./Model.ts`):
  - **Variable-weight & price-embedded retail barcode parser** (`EAN-13` prefixes `02`, `20–29`; `UPC-A` prefix `2` with standard 4-digit and 5-digit price check digits).
  - **GS1-to-Commerce decoder** projecting parsed GS1 elements into typed commerce values (`Mass` for `310n`/`320n`, `Money` for `392n`, `DateTime.Utc` for `17`/`11`/`15`, `Count` for `30`/`37`) plus optional tare deduction (`Mass`) and `LineItem` construction.

## 2. Hard Constraints (Enforced by CI/Linter)

- **No comments** in `packages/**` (`recipt/no-comments`); only `/*#__PURE__*/` and `SAFETY:` are permitted.
- **Subpath imports only** from `effect/*` (never `import ... from "effect"`).
- **Effect v4 idioms**: `Schema.Class`, `Schema.TaggedError`, `Effect.Effect`, `Option`, `Match`, `dual`, generic `Array<T>` / `ReadonlyArray<T>`.
- **No `null`, `throw`, `any`, `instanceof`, runtime `typeof`, or non-null `!`**.
- **Complexity <= 15** per function (decompose parser states cleanly).
- **Tree-shakeable**: add `./barcode/Gs1` and `./BarcodeScan` to both `exports` and `publishConfig.exports` in `packages/receipt/package.json`, and re-export from `src/barcode/index.ts` and `src/index.ts`.

## 3. Detailed Workstreams

### Workstream A — Leaf GS1 Engine (`packages/receipt/src/barcode/Gs1.ts`)

1. **Errors** (extend `src/barcode/Error.ts` or define in `Gs1.ts` and include in `BarcodeError`):
   - `InvalidGs1DataError` (`reason`, `ai?`, `position?`) as `Schema.TaggedError`.
2. **Models (`Schema.Class`)**:
   - `Gs1Element`: `{ ai: string, value: string, decimalPlaces?: number }`
   - `Gs1Message`: `{ elements: ReadonlyArray<Gs1Element> }`
3. **Supported Application Identifiers** (GS1 General Specifications):
   - Fixed-length AIs (no FNC1 terminator needed):
     - `00` (SSCC, 18 digits, mod-10 check digit)
     - `01` (GTIN, 14 digits, mod-10 check digit)
     - `02` (GTIN of contained trade items, 14 digits, mod-10 check digit)
     - `11` (Production date, `YYMMDD`)
     - `13` (Packaging date, `YYMMDD`)
     - `15` (Best before date, `YYMMDD`)
     - `17` (Expiration date, `YYMMDD`)
     - `3100`–`3105` (Net weight in `kg`, 6 digits, last AI digit = decimal places `0..5`)
     - `3200`–`3205` (Net weight in `lb`, 6 digits, last AI digit = decimal places `0..5`)
   - Variable-length AIs (terminated by FNC1 `\x1D` / `\u00CF` or end of string):
     - `10` (Batch/lot number, 1–20 chars)
     - `21` (Serial number, 1–20 chars)
     - `30` (Variable count of items, 1–8 digits)
     - `37` (Count of trade items, 1–8 digits)
     - `3920`–`3923` (Applicable amount payable, single currency, 1–15 digits, last AI digit = decimal places `0..3`)
4. **Functions**:
   - `parseElementString(raw: string): Effect.Effect<Gs1Message, BarcodeError>` — strips optional symbology identifier prefix (`]C1`, `]d2`, `]Q3`) and leading FNC1 (`\x1D` / `\u00CF`), parses sequential AIs, validates fixed lengths, date syntax (`MM` 01–12, `DD` 00–31), and GTIN/SSCC check digits via `CheckDigit`.
   - `parseHri(hri: string): Effect.Effect<Gs1Message, BarcodeError>` — parses parenthesized human-readable strings like `"(01)09506000134352(10)ABC123(17)261231"`.
   - `formatElementString(message: Gs1Message, options?: { separator?: string }): Effect.Effect<string, BarcodeError>` — emits canonical element string inserting `\x1D` (default) after variable-length AIs only when another element follows.
   - `formatHri(message: Gs1Message): string` — emits `"(01)...(10)..."`.
   - `parseDigitalLink(uri: string): Effect.Effect<Gs1Message, BarcodeError>` — parses standard GS1 Digital Link paths (`/01/<gtin>/10/<lot>/21/<serial>?17=<yymmdd>&3103=<weight>`), percent-decoding values.
   - `formatDigitalLink(baseUrl: string, message: Gs1Message): Effect.Effect<string, BarcodeError>` — builds canonical Digital Link URI with primary identification key (`01` / `00`) in path, key qualifiers (`10`, `21`) in path, and data attributes (`17`, `310n`, `320n`, `392n`) in query string.
   - `encodeCode128(message: Gs1Message): Effect.Effect<BitRun, BarcodeError>` — formats element string using `\u00CF` (FNC1) and delegates to `Code128.encode(..., { ean128: true })`.

### Workstream B — Retail Variable-Weight & Commerce Scan Bridge (`packages/receipt/src/BarcodeScan.ts`)

1. **UPC-A Random-Weight (Prefix `2`)**:
   - Standard 12-digit layout: `2` + 5-digit PLU (`d2..d6`) + price check digit (`d7`) + 4-digit price (`d8..d11`) + GTIN check digit (`d12`), plus 5-digit price variant (`2` + 5-digit PLU + 5-digit price + GTIN check digit when `hasPriceCheckDigit: false`).
   - Implement the exact GS1/UPC **4-digit price check digit** (`d7`) algorithm:
     - Weighting tables: `2-minus` (`[0, 2, 4, 6, 8, 9, 1, 3, 5, 7]`) for positions 1 & 2, `3` (`[0, 3, 6, 9, 2, 5, 8, 1, 4, 7]`) for position 3, `5-minus` (`[0, 5, 9, 4, 8, 3, 7, 2, 6, 1]`) for position 4; sum mod 10, then multiply by 3 mod 10.
   - Expose `computeUpcPriceCheckDigit(fourDigits: string)` and `parseUpcVariablePrice(barcode: string, currency: Currency<C>, options?)`.
2. **EAN-13 Variable-Weight / Price-Embedded (`02`, `20`–`29`)**:
   - Configurable `Ean13VariableTemplate` (`Schema.Class` or typed config) with built-in standard presets:
     - `weightGrams`: prefix (`"20"`..`"29"` / `"02"`), 5-digit PLU, 5-digit weight in grams (`Mass.g`), GTIN check digit.
     - `weightKilograms`: 5-digit PLU, 5-digit weight with configurable decimals (default 3 -> `0.001 kg`), optional internal check digit.
     - `priceMinorUnits`: 5-digit PLU, 5-digit price in currency minor units (`Money.fromMinorUnits`), optional internal price check digit.
   - Validate full EAN-13 check digit via `CheckDigit.verifyGtinCheckDigit` before slicing fields.
   - Expose `parseEan13Variable(barcode: string, template, currency?)`.
3. **GS1 Commerce Projection & Tare Deduction**:
   - `Gs1TradeItem` (`Schema.Class`): `{ gtin?: string, batch?: string, serial?: string, expiryDate?: DateTime.Utc, productionDate?: DateTime.Utc, bestBeforeDate?: DateTime.Utc, netWeight?: Quantity, price?: Money, count?: number, raw: Gs1Message }`.
   - `parseGs1Date(yymmdd: string)`: applies GS1 century windowing (standard sliding window relative to current/reference year, default pivot 2000–2099 with explicit `referenceYear` option for pure determinism!) and **GS1 day-`00` rule** (day `00` resolves to the last calendar day of that month, e.g., `"240200"` -> `2024-02-29`).
   - `fromGs1Message(message: Gs1Message, options?: { currency?: Currency<C>, referenceYear?: number }): Effect.Effect<Gs1TradeItem, ...>`:
     - Converts `310n` -> `Mass.kg(Rational.make(BigInt(digits), 10n ** BigInt(n)))`.
     - Converts `320n` -> `Mass.lb(Rational.make(BigInt(digits), 10n ** BigInt(n)))`.
     - Converts `392n` -> `Money` (requires `currency` option when `392n` is present).
   - `applyTare(grossWeight: Quantity<"Mass">, tareWeight: Quantity<"Mass">): Effect.Effect<Quantity<"Mass">, InvalidPricingStateError>`:
     - Exact `Mass` subtraction via `Quantity.subtract`, clamping or failing cleanly if `tare > gross` (explicit policy option: `"fail"` default or `"clamp-zero"`).

## 4. Test & Verification Strategy

1. **`packages/receipt/test/barcode/Gs1.test.ts`**:
   - Official GS1 General Specifications vectors:
     - Fixed + variable AI chaining (`"(01)09506000134352(10)ABC123(17)261231"` <-> `"010950600013435210ABC123\x1D17261231"`).
     - Symbology identifier stripping (`]C1`, `]d2`).
     - Invalid GTIN check digit in `(01)` fails with `InvalidCheckDigitError` / `InvalidGs1DataError`.
     - GS1 Digital Link round-trips (`https://id.gs1.org/01/09506000134352/10/ABC123?17=261231&3103=001250`).
     - `encodeCode128` produces valid `BitRun` starting with CODE128 start + FNC1.
2. **`packages/receipt/test/core/BarcodeScan.test.ts`**:
   - UPC-A prefix `2` random-weight test vectors verifying both 4-digit price check digit and GTIN check digit (`212345X0499Y` -> PLU `"12345"`, `$4.99`).
   - EAN-13 `20`–`29` / `02` weight-in-grams, weight-in-kg, and price-embedded templates.
   - GS1 date day-`00` leap year (`"240200"` -> `2024-02-29`) and non-leap year (`"250200"` -> `2025-02-28`).
   - Exact `Mass` (`3103` `001250` -> `1.25 kg` = `1250 g`) and tare deduction (`1.25 kg - 50 g = 1.20 kg`).
3. **Property Tests (`effect/Arbitrary`)**:
   - `parseElementString(formatElementString(msg)) === msg` and `parseHri(formatHri(msg)) === msg`.
   - `parseDigitalLink(formatDigitalLink("https://example.com", msg))` preserves all AIs.
   - `applyTare(gross, tare) + tare === gross` for all `gross >= tare`.

## 5. Subagent Handover Split

1. **Subagent 1 (Leaf GS1 Engine)**:
   - Owns `src/barcode/Gs1.ts`, `src/barcode/Error.ts`, `src/barcode/index.ts`, `test/barcode/Gs1.test.ts`.
2. **Subagent 2 (Commerce Scan Bridge & Exports)** — runs after Subagent 1:
   - Owns `src/BarcodeScan.ts`, `src/index.ts`, `test/core/BarcodeScan.test.ts`, `packages/receipt/package.json`, `ROADMAP.md`, `README.md`, `packages/receipt/README.md`, and runs all verification gates:
     ```sh
     pnpm build && pnpm format:check && pnpm typecheck && pnpm lint && pnpm integrity && pnpm test && pnpm verify:pack
     ```
