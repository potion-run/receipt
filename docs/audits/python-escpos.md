# python-escpos v3.1 Audit

Reference mirror: `.agent_sources/github.com/python-escpos/python-escpos` (`v3.1`, commit `0d22896689647a38c96457b221944c7472608744`, MIT). Its `capabilities-data` submodule (`escpos-printer-db` `4006299c0fa82bc4d4c297663628346ce3eff6c5`, CC-BY-4.0) is initialized by the vendor script.

## Snapshot

| Metric | python-escpos v3.1 | This repo (`printer/*`) |
| --- | ---: | ---: |
| Source size | 5,025 Python LOC across 21 files | 3,878 TS LOC across 14 files |
| Tests | 2,823 LOC, 174 test functions | 2,032 LOC, property + golden tests |
| Printer profiles | 35 | 0 (hardcoded defaults) |
| Code pages | 69 before profile filtering | 3 (`cp437`, `cp858`, `utf8`) |
| Capability feature flags | 13 | 0 |
| Protocols | ESC/POS | ESC/POS + StarPRNT |
| Transports | 8 (`Usb`, `Serial`, `Network`, `File`, `LP`, `Cups`, `Win32Raw`, `Dummy`) | 5 (`Tcp`, `Memory`, `WebSerial`, `WebUsb`, plus `Router`) |
| Previews | none | SVG + text (incl. Unicode QR) |
| Device profiles / auto codepage | yes | no |

The 96 KB capability database is a meaningful part of the reference: 35 profiles across 17 vendors, 69 encodings, feature flags for cut/barcode/image/QR/pulse support, per-font column counts, DPI/paper width, colors, and per-printer code page slots.

## Executive verdict

- **Simple receipt path is largely covered.** Text, layout, bold/underline/invert/size, native + raster barcodes, native + raster QR, raster images, cut, drawer pulse, beep, TCP, and multi-station routing work.
- **Overall ESC/POS surface coverage is roughly 35–45%.** Missing depth is concentrated in printer profiles, code pages, richer hardware commands, image modes, barcode variants/options, and bidirectional status/transports.
- **The highest-value port is not more imperative API surface — it is device capability metadata + encoding.** Porting the profile model and a deterministic subset of the encoding tables removes the hardcoded width/codepage/capability assumptions.
- **Do not port the Python architecture wholesale.** The declarative `Doc` AST, typed Effect errors, schema serialization, previews, StarPRNT support, and property tests are stronger. Port semantics and byte tables, not mutable printer state.
- **One real bug was found and fixed during the audit:** `EscPos` text-size encoding had width/height nibbles swapped (`GS ! n`). Width belongs in bits 4–6 and height in bits 0–2. Added asymmetric tests (`2x1` → `0x10`, `1x2` → `0x01`).

## Coverage scorecard

| Area | Coverage | Already present | Missing in this repo |
| --- | --- | --- | --- |
| Receipt layout | High (~85%) | Text wrapping, aligned columns, rules, feed, style scoping, section mappers, SVG/text previews | Tabs/control characters, line spacing, `ESC d n` print-and-feed control, block text via explicit columns |
| Text styling | Medium (~55%) | Bold, 1-dot underline on/off, invert, size `1–2` | Font A/B, underline mode 2, custom size `1–8`, density `0–8`, smooth, upside-down/flip, color |
| Native barcodes | Low (~30%) | EAN-13, EAN-8, UPC-A, CODE128; height + HRI below/off | Width `2–6`, HRI font and above/both positions, function type A/B, UPC-E, CODE39, ITF, NW7/CODABAR, CODE93, GS1-128, GS1 DataBar |
| Software barcodes | Medium (~35%) | 7 symbologies rasterized (`code128`, `ean13`, `ean8`, `upca`, `upce`, `code39`, `itf14`) with GTIN check-digit validation | NW7/CODABAR, CODE93, ITF (non-14), GS1 family, ISBN/ISSN/JAN/PZN aliases, text label rendering in raster output |
| QR | Medium-High (~70%) | Native GS ( k model 2, EC L/M/Q/H, size `1–8`, raster fallback, alignment via `Doc.align` | Models 1/micro, native size `9–16`, model validation options, configurable quiet zone/software border |
| Images | Medium-Low (~35%) | Raster `GS v 0` mode 0, mono/RGBA input, typed validation | Column `ESC *`, graphics `GS ( L`, density modes, height fragmentation, centering, profile max-width check, high/low-density bits, alpha compositing over white |
| Encoding | Low (~15%) | Static CP437/CP858 tables + UTF-8 passthrough; errors on unrepresentable glyphs | 66+ codepages, profile-aware slot indexes, automatic per-run codepage switching, fallback symbol, forced encoding mode |
| Profiles/capabilities | None (0%) | Hardcoded widths (`42`/`48`) and command availability | Profile registry, feature flags, per-font columns, DPI/paper width, colors, code page maps, inherited profiles |
| Hardware/peripherals | Low-Medium (~25%) | Init, cut full/partial, drawer pulse, beep | Cut-with-feed and profile cut fallback, drawer custom timing/pin convention, panel buttons, hardware select/reset, line display, slip/roll station commands, buzzer times/duration `1–9` |
| Status/readback | None (0%) | Write-only transport | DLE EOT queries, is-online/paper-status parsers, transport `read`, persistent TCP session |
| Transports | Medium (~40%) | TCP (connect/write/close + timeout), memory, WebSerial, WebUsb, retry router | Serial, file/device, UNIX LP, CUPS, Windows spooler, host USB, persistent connection |
| Architecture/tooling | Ahead | Declarative serializable `Doc`, Effect typed errors, pure deterministic encoding, StarPRNT, previews, property tests | — |

## What is directly portable

Roughly 2.5k lines of the Python package are pure ESC/POS semantics, constants, encoding, image conversion, and capability loading. CLI/config (~750 LOC) and platform transport glue (~1.3k LOC) are separate concerns.

Priority order:

### P0 — Profiles, capabilities, and encoding (highest leverage)

1. **Port the profile schema/data subset** from `escpos-printer-db`: 35 profiles, features (`barcodeA/B`, `bitImageRaster/Column`, `graphics`, `highDensity`, `paperFullCut/PartCut`, `qrCode`, `pulseStandard/Bel`), `fonts[*].columns`, `media.dpi/width`, `colors`, `codePages`. Keep it immutable/typed with Effect Schema and make it optional in `EncodeOptions` (`profile?: Profile | ProfileName`). Defaults must stay backward compatible.
2. **Add profile-aware width/feature selection** instead of hardcoded 42/48 columns and unconditional commands. Example: skip unsupported cut/barcode/QR modes or fail with a typed reason; choose fallback renderer only when explicitly enabled.
3. **Grow code page support.** Only 6 of 69 encodings have explicit glyph tables in the upstream DB; the rest are Python codecs. JS lacks built-in legacy encoders, so generate compact mapping tables (or copy only high-value pages: CP850, CP852, CP857, CP866, CP1250–1252, ISO-8859-15, CP932/Shift-JIS) at build time. Model `"auto"` codepage switching as deterministic text segmentation (pre-scan characters, switch `ESC t` only on boundaries), with explicit `"error"` vs `"replace"` fallback behavior.
4. **Preserve attribution** if vendoring capability data: code is MIT, `escpos-printer-db` data is CC-BY-4.0.

### P1 — High-value ESC/POS command coverage

- Style: font A/B (`ESC M`), underline mode `0/1/2`, custom size `1–8` (`GS !`), density `0–8` (`GS |`), smooth (`GS b`), flip (`ESC {`), color (`ESC r`). Extend `TextStyle` and state-transition diffing; keep scoped restoration.
- Feed/spacing: line spacing (`ESC 2`, `ESC 3`, `ESC A`, `ESC +`), print-and-feed (`ESC d n`), and optional feed-before-cut matching python-escpos behavior.
- Barcodes: width, HRI position above/below/both/off, HRI font A/B, function type A/B; native UPC-E/CODE39/ITF/NW7/CODABAR/CODE93/GS1 variants; software aliases and text rendering if scannability is preserved.
- QR: model 1/micro option, size up to 16, configurable quiet zone in raster mode.
- Drawer/buzzer: custom on/off pulse timings, configurable buzzer times/duration (`ESC B` `1–9`), preserve StarPRNT BEL behavior.
- Hardware: panel buttons, hardware select/reset, line-display commands, slip/roll station commands, tabs/control characters.

### P2 — Image pipeline parity

Port the three ESC/POS image commands (`GS v 0` raster, `ESC *` column, `GS ( L` graphics), plus:

- alpha compositing over white and grayscale conversion matching Pillow semantics closely enough for test images;
- configurable threshold/dither and density;
- height fragmentation;
- centering against profile pixel width;
- max-width validation from profile;
- reuse existing `RasterImageData` so previews and all protocols share one input type.

### P3 — Status, readback, and more transports

- Make `PrinterTransport` optionally bidirectional (`read?:`) and add status query helper/parsers for `DLE EOT` online and paper flags.
- Consider persistent TCP connections for latency and readback while preserving reconnect/retry semantics.
- Add Node-friendly tree-shakeable adapters by value: file/device (`node:fs`), UNIX `lp` (`node:child_process`), serial/WebSerial, Windows spooler/CUPS where practical. Avoid adding heavy optional deps to the core package.

## Test vectors worth porting from python-escpos

The upstream tests are compact and byte-exact; porting them into our encoder tests is cheap and catches compatibility regressions:

- `test_function_barcode.py`: exact EAN-13 hardware barcode byte sequence.
- `test_function_image.py`: black/white/transparent raster, column, graphics, fragmentation, centering and width-error vectors.
- `test_function_qr_native.py`: exact native QR default/EC/size/model sequences.
- `test_functions.py`: line-spacing reset/divisor validation.
- `test_function_cut.py`: no-feed cut sequence.
- `test_function_panel_button.py`, `test_function_linedisplay.py`, `test_function_buzzer.py`: hardware command bytes.
- `test_magicencode.py`: CP858/CP437 switching and fallback semantics (when auto encoding is added).
- `test_image.py`: image conversion fixtures (`black`, `white`, `black_white`, `black_transparent`, split).

## Do not port as-is

- Global mutable printer state (`set`/`set_with_default`) — keep scoped `Doc.style` transitions.
- Runtime `print(...)` side effects and warning logs inside library calls.
- Silent replacement/failure policy (`?` fallback by default), GB18030 shortcut for CJK, and forced global encoding mutation.
- Regex-only barcode validation without check-digit verification — ours is already stricter.
- Python exception hierarchy and CLI/config/YAML stack — our typed errors and Effect layers cover the library use case.
- Raw `_raw` imperative escape hatch as the primary API — keep declarative `Doc`; add explicit nodes only for missing semantics.

## Recommendation

Start with **P0 + P1 style/barcode options + porting upstream byte tests**. That closes the majority of real-world printer compatibility gaps with bounded pure code and no new runtime dependencies. Defer P2/P3 until profiles are in place, since image mode and hardware command selection should be driven by profile capabilities rather than guessed.

## Implemented follow-up (POS-focused port)

Completed from the prioritized port plan:

- **Profiles/capabilities:** ported all 35 profiles (features, fonts/columns, media width/DPI, colors) into `printer/Profile.ts` + `ProfileData.ts`; `EncodeOptions.profile` supports names or custom profiles.
- **Images:** added `Doc.rasterImage` options for `raster` (`GS v 0`), `column` (`ESC *`), `graphics` (`GS ( L`), fragment height (default 960), density flags, profile width validation, automatic profile feature selection, and oversized-graphics fragment splitting.
- **Cuts:** feed-before-cut default (6 lines via `ESC d n`), no-feed `GS V B 0`, custom feed counts, and profile full/partial fallback.
- **Barcodes:** added width `2–6` (Star `1–3`), HRI font/position (`off`/`above`/`below`/`both`), `auto` raster fallback, profile capability gating, CODE128 `{A/{B/{C` normalization, and raster width scaling.
- **QR:** added native model `1`/`2`/`micro`, native size `1–16`, and profile QR fallback.
- **Status/readback:** added optional transport `read`/`query`, TCP query exchange with chunk accumulation, and ported DLE EOT online/paper status decoders.
- **Tests:** ported byte-exact python-escpos image, barcode, native QR, cut, profile, and status vectors plus regression coverage for image modes, fragmentation, graphics length bounds, CODE128 prefixes, and StarPRNT behavior.
- **Bug fix:** corrected `GS ! n` width/height nibbles in `EscPos`.

Still deferred for the current POS: full codepage/auto-encoding tables (POS rasterizes non-Latin text), extra peripheral commands, and platform-specific transports.
