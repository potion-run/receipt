# Plan: Commerce Payment & Fiscal QR Payloads (Milestone 18)

Handover plan for implementing EMVCo Merchant-Presented Mode (MPM) payment QRs, EPC SEPA Credit Transfer QRs, ZATCA TLV fiscal QRs, and signed receipt lookup tokens—bridging `ReceiptSnapshot` and `Money` directly into `printer/Doc.qrCode` and `barcode/Qr`.

## 1. Architecture & Domain Boundaries (`oxlint.config.ts`)

Respect the existing unidirectional dependency DAG without weakening any lint rules:

- **Leaf domain (`packages/receipt/src/barcode/`)** — may only import `effect/*` and sibling `barcode/*`:
  - **`src/barcode/Emvco.ts`**: Pure EMVCo MPM recursive TLV (`ID(2) + Len(2) + Value`) encoder/decoder + **CRC-16/CCITT-FALSE** (`poly 0x1021`, `init 0xFFFF`, no input/output reflection, no final XOR).
  - **`src/barcode/Tlv.ts`**: Pure binary TLV (`Tag(1) + Len(1) + UTF-8/bytes`) encoder/decoder + pure Base64 encode/decode helpers (zero Node `Buffer` dependency so it stays runtime-agnostic for browser/edge/Node).
- **Core domain (`packages/receipt/src/`)** — may import `effect/*`, `./barcode/*`, `./money/*`, `./Model.ts`:
  - **`src/PaymentQr.ts`**:
    - EMVCo MPM payment QR builder/parser driven by `Money<C>` and `ReceiptSnapshot` (with ISO-4217 numeric currency code lookup for standard currencies).
    - EPC SEPA Credit Transfer QR (`BCD\n002\n1\nSCT\n...`) builder/parser strictly typed for `EUR` (`Money<"EUR">`).
  - **`src/FiscalQr.ts`**:
    - ZATCA Phase 1 & Phase 2 fiscal QR TLV builder/parser driven directly by `ReceiptSnapshot` + seller tax metadata.
    - Compact signed receipt lookup token (`ReceiptToken`) with a pluggable `ReceiptSigner` (`Context.Service`) + default Web Crypto HMAC-SHA256 layer for instant POS return/lookup QR scanning.

## 2. Hard Constraints (Enforced by CI/Linter)

- **No comments** in `packages/**` (`recipt/no-comments`); only `/*#__PURE__*/` and `SAFETY:` are permitted.
- **Subpath imports only** from `effect/*` (never `import ... from "effect"`).
- **Effect v4 idioms**: `Schema.Class`, `Schema.TaggedError`, `Context.Service`, `Layer`, `Effect.Effect`, `Option`, `Match`, generic `Array<T>` / `ReadonlyArray<T>`.
- **No `null`, `throw`, `any`, `instanceof`, runtime `typeof`, or non-null `!`**.
- **Complexity <= 15** per function.
- **Runtime-agnostic**: use `TextEncoder`/`TextDecoder` and Web Crypto (`globalThis.crypto.subtle`) or pure Uint8Array ops—never Node-only `Buffer` or `node:crypto` in `src/barcode/` or core `src/*.ts`.
- **Tree-shakeable**: add `./barcode/Emvco`, `./barcode/Tlv`, `./PaymentQr`, and `./FiscalQr` to both `exports` and `publishConfig.exports` in `packages/receipt/package.json`, and re-export from `src/barcode/index.ts` and `src/index.ts`.

## 3. Detailed Workstreams

### Workstream A — Leaf EMVCo TLV + CRC-16 & Binary TLV (`src/barcode/Emvco.ts`, `src/barcode/Tlv.ts`)

1. **`src/barcode/Emvco.ts`**:
   - `crc16CcittFalse(input: string | Uint8Array): number` and `formatCrc16(crc: number): string` (uppercase 4-char hex, e.g., `"29B1"`).
   - `EmvcoField` (`Schema.Class`): `{ id: string, value: string }` (where `id` is 2 ASCII digits `"00"`–`"99"` and `value.length <= 99` in UTF-8 bytes or characters per EMVCo spec).
   - `encodeFields(fields: ReadonlyArray<EmvcoField>): Effect.Effect<string, BarcodeError>` — encodes each field as `id + len(2-digit) + value`.
   - `encodePayload(fields: ReadonlyArray<EmvcoField>): Effect.Effect<string, BarcodeError>` — appends `"6304"` + `formatCrc16(crc16CcittFalse(body + "6304"))`.
   - `decodeFields(raw: string): Effect.Effect<ReadonlyArray<EmvcoField>, BarcodeError>` — parses sequential `ID(2) + Len(2) + Value` fields, failing with typed error on truncated/malformed input.
   - `decodePayload(raw: string): Effect.Effect<ReadonlyArray<EmvcoField>, BarcodeError>` — validates trailing tag `"63"` (length 4) and verifies CRC-16/CCITT-FALSE checksum before returning fields.
   - `encodeTemplate(id: string, subfields: ReadonlyArray<EmvcoField>)` & `decodeTemplate(value: string)` for nested Merchant Account Information (`26`–`51`) and Additional Data (`62`) templates.
2. **`src/barcode/Tlv.ts`**:
   - `TlvEntry` (`Schema.Class`): `{ tag: number, value: Uint8Array }` (1-byte tag `1..255`, 1-byte length `0..255`; optionally support multi-byte lengths if needed for Phase 2 signatures > 255 bytes or fail cleanly with length error).
   - `encode(entries: ReadonlyArray<TlvEntry>): Effect.Effect<Uint8Array, BarcodeError>`
   - `decode(bytes: Uint8Array): Effect.Effect<ReadonlyArray<TlvEntry>, BarcodeError>`
   - `toBase64(bytes: Uint8Array): string` & `fromBase64(encoded: string): Effect.Effect<Uint8Array, BarcodeError>` (pure RFC 4648 Base64 without `Buffer`).
   - Convenience text helpers: `utf8Entry(tag: number, text: string)` and `decodeUtf8(entry: TlvEntry): string`.

### Workstream B — Payment QRs (`packages/receipt/src/PaymentQr.ts`)

1. **EMVCo MPM Payment Payload**:
   - `EmvcoPaymentRequest` (`Schema.Class`):
     - `pointOfInitiation`: `"static" | "dynamic"` (`"11"` | `"12"`, default `"dynamic"` when `amount` is set)
     - `merchantAccounts`: `ReadonlyArray<{ tag: number (26..51), guid: string, fields: ReadonlyArray<{ id: string, value: string }> }>`
     - `merchantCategoryCode`: 4-digit MCC (e.g., `"5812"` restaurants, `"5411"` grocery)
     - `currency`: `Currency<C>` (mapped to 3-digit ISO-4217 numeric code, e.g., `USD -> "840"`, `EUR -> "978"`, `GBP -> "826"`, `JPY -> "392"`, `SGD -> "702"`, `BRL -> "986"`, `THB -> "764"`, `IDR -> "360"`, `MYR -> "458"`, `SAR -> "682"`, `AED -> "784"`, `INR -> "356"`, `CAD -> "124"`, `AUD -> "036"`, `CHF -> "756"`, plus optional explicit `currencyNumericCode` override for unlisted currencies)
     - `amount?`: `Money<C>` (formatted via exact decimal string, <= 13 chars, positive)
     - `countryCode`: 2-letter ISO-3166 alpha-2 (e.g., `"US"`, `"SG"`, `"BR"`)
     - `merchantName`: 1–25 chars
     - `merchantCity`: 1–15 chars
     - `postalCode?`: optional tag `61`
     - `tipIndicator?`: `"prompt" | { type: "fixed", amount: Money<C> } | { type: "percent", percent: string }` (tags `55`, `56`, `57`)
     - `additionalData?`: `{ billNumber?: string, referenceLabel?: string, storeLabel?: string, terminalLabel?: string, purpose?: string }` (tag `62` subfields `01`, `05`, `03`, `07`, `08`)
   - `encodeEmvco(request): Effect.Effect<string, ...>`
   - `emvcoFromReceipt(snapshot: ReceiptSnapshot, config): Effect.Effect<string, ...>` — populates `amount` from `snapshot.totals.grandTotal`, `currency` from `snapshot.currency`, and `referenceLabel` from `snapshot.id`.
2. **EPC SEPA Credit Transfer QR (EPC069-12 v2.1)**:
   - `EpcSepaRequest` (`Schema.Class`):
     - `bic?`: optional 8 or 11 char BIC (optional in Version `002`)
     - `beneficiaryName`: 1–70 chars
     - `iban`: validated IBAN (strip spaces, check length 15–34, verify MOD-97-10 check digits!)
     - `amount?`: `Money<"EUR">` (`0.01` <= amount <= `999999999.99`, formatted as `"EUR12.34"`)
     - `purpose?`: optional 4-char ISO 20022 purpose code
     - `remittanceReference?` (max 35 chars) or `remittanceText?` (max 140 chars) — mutually exclusive per EPC spec!
     - `information?`: optional max 70 chars
   - `encodeEpcSepa(request): Effect.Effect<string, ...>` — emits 12-line `\n`-delimited payload starting with `BCD\n002\n1\nSCT\n...`, validating total UTF-8 byte length <= 331 bytes (EPC QR Version 13 / ECC M limit).
   - `parseEpcSepa(payload: string): Effect.Effect<EpcSepaRequest, ...>` — full round-trip parser.
   - `epcSepaFromReceipt(snapshot: ReceiptSnapshot, config): Effect.Effect<string, ...>` — fails with typed error if `snapshot.currency.code !== "EUR"`.

### Workstream C — Fiscal QRs & Signed Receipt Tokens (`packages/receipt/src/FiscalQr.ts`)

1. **ZATCA Phase 1 & Phase 2 Fiscal QR**:
   - `ZatcaQrPayload` (`Schema.Class`):
     - Tag 1: `sellerName` (non-empty UTF-8 string)
     - Tag 2: `vatNumber` (15-digit Saudi VAT registration number, or configurable validation)
     - Tag 3: `timestamp` (`DateTime.Utc` formatted as ISO-8601 `YYYY-MM-DDTHH:mm:ssZ`)
     - Tag 4: `invoiceTotal` (`Money<string>`, decimal string with currency scale)
     - Tag 5: `vatTotal` (`Money<string>`, decimal string with currency scale)
     - Optional Phase 2 fields: Tag 6 (`invoiceHash?: Uint8Array`), Tag 7 (`ecdsaSignature?: Uint8Array`), Tag 8 (`publicKey?: Uint8Array`), Tag 9 (`certificateSignature?: Uint8Array`)
   - `encodeZatca(payload): Effect.Effect<string, ...>` -> Base64 TLV string ready for `Doc.qrCode`.
   - `decodeZatca(base64: string): Effect.Effect<DecodedZatcaQr, ...>` -> decodes and validates required Tags 1–5.
   - `zatcaFromReceipt(snapshot: ReceiptSnapshot, config: { sellerName, vatNumber, timestamp, phase2? }): Effect.Effect<string, ...>` — extracts `invoiceTotal` (`snapshot.totals.grandTotal`) and `vatTotal` (`snapshot.totals.taxTotal`).
2. **Signed Receipt Lookup Token**:
   - `ReceiptSigner` (`Context.Service`): `{ sign(payload: string): Effect.Effect<string, ...>, verify(payload: string, signature: string): Effect.Effect<boolean, ...> }`.
   - Built-in `hmacSha256SignerLayer(secret: Uint8Array)` using Web Crypto `crypto.subtle` (Base64URL signature) + deterministic pure test layer.
   - `encodeReceiptToken(snapshot: ReceiptSnapshot, issuedAt: DateTime.Utc): Effect.Effect<string, ..., ReceiptSigner>` -> compact URL-safe token `"rcpt1.<receiptId>.<epochSec>.<currency>.<minorUnits>.<sig>"`.
   - `verifyReceiptToken(token: string): Effect.Effect<VerifiedReceiptToken, ..., ReceiptSigner>` -> parses and cryptographically verifies signature (constant-time comparison).

## 4. Test & Verification Strategy

1. **`packages/receipt/test/barcode/Emvco.test.ts`**:
   - **Standard CRC-16/CCITT-FALSE check value**: `"123456789"` -> `0x29B1` (`"29B1"`).
   - **EMVCo MPM v1.0 Appendix A reference payload** decode + CRC verification + re-encode round-trip.
   - Tampering with any single character fails `decodePayload` with CRC mismatch error.
2. **`packages/receipt/test/barcode/Tlv.test.ts`**:
   - Official **ZATCA Phase 1 sample vector**:
     - Tag 1 `"Bobs Records"`, Tag 2 `"310122393500003"`, Tag 3 `"2022-04-25T15:30:00Z"`, Tag 4 `"1000.00"`, Tag 5 `"150.00"` -> verify exact Base64 TLV round-trip and byte layout (`[0x01, 0x0c, ...]`).
   - Pure Base64 round-trips (0, 1, 2, 3+ byte padding boundaries) and invalid Base64 rejection.
3. **`packages/receipt/test/core/PaymentQr.test.ts`**:
   - EMVCo payment QR built from `ReceiptSnapshot` -> decoded back via `Emvco.decodePayload` -> passed into `Qr.encodeText` -> renders scannable SVG via `printer/Svg.render(Doc.fromReceipt(snapshot, { qrData }))`.
   - EPC SEPA QR: valid EUR IBAN (`DE89370400440532013000`), invalid IBAN check-digit rejection, non-EUR currency rejection, mutually exclusive remittance reference/text enforcement, 331-byte limit enforcement, round-trip `parseEpcSepa(encodeEpcSepa(req))`.
4. **`packages/receipt/test/core/FiscalQr.test.ts`**:
   - `zatcaFromReceipt` -> `decodeZatca` round-trip (Phase 1 and Phase 2 tags 1–9).
   - `encodeReceiptToken` -> `verifyReceiptToken` round-trip with `hmacSha256SignerLayer`; tampered amount or receiptId fails verification.
5. **Property Tests (`effect/Arbitrary`)**:
   - `Emvco.decodePayload(Emvco.encodePayload(fields))` round-trip for arbitrary valid fields.
   - `Tlv.decode(Tlv.encode(entries))` and `Tlv.fromBase64(Tlv.toBase64(bytes))` round-trips.
   - Any generated `PaymentQr` or `FiscalQr` payload encodes cleanly into `barcode/Qr.encodeText(..., { errorCorrection: "M" })` without capacity errors.

## 5. Subagent Handover Split

1. **Subagent 1 (Leaf EMVCo & Binary TLV)**:
   - Owns `src/barcode/Emvco.ts`, `src/barcode/Tlv.ts`, `src/barcode/Error.ts`, `src/barcode/index.ts`, `test/barcode/Emvco.test.ts`, `test/barcode/Tlv.test.ts`.
2. **Subagent 2 (Payment & Fiscal QR Core Modules)** — runs after Subagent 1:
   - Owns `src/PaymentQr.ts`, `src/FiscalQr.ts`, `src/index.ts`, `test/core/PaymentQr.test.ts`, `test/core/FiscalQr.test.ts`, `packages/receipt/package.json`, `ROADMAP.md`, `README.md`, `packages/receipt/README.md`, and runs all verification gates:
     ```sh
     pnpm build && pnpm format:check && pnpm typecheck && pnpm lint && pnpm integrity && pnpm test && pnpm verify:pack
     ```
