# @recipt/printer

Thermal receipt and kitchen printer engine for `recipt`: a composable document AST, pure ESC/POS and StarPRNT byte encoders, plain-text and SVG previews, pluggable transports, and a multi-station router. The package is ESM-only, marked `sideEffects: false`, and exports granular subpaths. It has no dependency on `@recipt/presets`, `@recipt/persistence`, `effect/sql`, or `effect/persistence`.

## Subpaths

| Subpath                                   | Exports                                                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@recipt/printer`                         | Namespace barrel re-exporting every public module below                                                                                        |
| `@recipt/printer/Doc`                     | `Doc` schema, layout combinators (`empty`, `text`, `line`, `columns`, `keyValue`, `rule`, `feed`, `vsep`, `align`, `center`, `right`, `style`, `bold`, `underline`, `doubleSize`, `when`), hardware nodes (`barcode`, `qrCode`, `rasterImage`, `cut`, `openDrawer`, `beep`), and mappers (`fromReceipt`, `fromKitchenTicket`, `fromShiftReport`) |
| `@recipt/printer/EscPos`                  | `encode(doc, options?)` — pure ESC/POS byte encoder returning `Effect<Uint8Array, PrinterEncodeError>`; `EncodeOptions` (`width`, `codepage`)     |
| `@recipt/printer/StarPrnt`                | `encode(doc, options?)` — pure StarPRNT/StarLine byte encoder returning `Effect<Uint8Array, PrinterEncodeError>`                                 |
| `@recipt/printer/Text`                    | `render(doc, options?)`, `renderLines(doc, options?)` — width-constrained plain-text preview                                                     |
| `@recipt/printer/Svg`                     | `render(doc, options?)`, `SvgOptions` — thermal-paper SVG preview with XML escaping                                                              |
| `@recipt/printer/Error`                   | `PrinterEncodeError`, `PrinterTransportError`, `PrinterError` typed failures                                                                     |
| `@recipt/printer/Transport`               | `PrinterTransport` `Context.Service` with `write(bytes: Uint8Array)` and `PrinterTransportService`                                               |
| `@recipt/printer/transport/Memory`        | `make()` → `MemoryPrinterHandle` (`jobs`, `clear`, `layer`) recording written buffers in memory                                                  |
| `@recipt/printer/transport/Tcp`           | `layer(config)` for raw TCP printers (`host`, `port` default `9100`, `timeoutMs`) with connect/write timeouts and scoped socket disposal         |
| `@recipt/printer/transport/WebSerial`     | `layer(sink)` wrapping a structural `WritableByteSink` (`write(bytes) => Promise<void>`) for Web Serial                                          |
| `@recipt/printer/transport/WebUsb`        | `layer(sink)` wrapping a structural `WritableByteSink` for Web USB                                                                                |
| `@recipt/printer/Router`                  | `PrinterRouter` `Context.Service`, `layer(targets, options?)`, `StationTarget`, `PrintJob`, `RouterOptions`, `StationId`, `Protocol`             |

## Encoders and previews

`EscPos.encode` and `StarPrnt.encode` are pure and deterministic. Both accept `EncodeOptions` (`width`, `codepage`) and fail with typed `PrinterEncodeError` for invalid barcodes, images, or text that cannot be represented in the selected codepage. `Text.render` and `Svg.render` preview any `Doc` without hardware; both default to a 42-column layout, while `Svg.render` accepts `width`, `fontSize`, and `padding`.

## Transports

`PrinterTransport` is a `Context.Service` whose `write` method accepts raw bytes and fails with `PrinterTransportError`.

```ts
import * as Effect from "effect/Effect";
import * as Doc from "@recipt/printer/Doc";
import * as EscPos from "@recipt/printer/EscPos";
import * as Memory from "@recipt/printer/transport/Memory";
import * as Transport from "@recipt/printer/Transport";

const program = Effect.gen(function* () {
  const printer = yield* Transport.PrinterTransport;
  const bytes = yield* EscPos.encode(Doc.line("Hello"));

  yield* printer.write(bytes);
});

await Effect.runPromise(program.pipe(Effect.provide((await Effect.runPromise(Memory.make())).layer)));
```

`Tcp.layer({ host })` connects on port `9100` by default, applies `timeoutMs` (default `5000`) to connect and write, and destroys its socket through `Effect.acquireRelease`. `WebSerial.layer(sink)` and `WebUsb.layer(sink)` accept any `{ write(bytes) }` `Promise` sink, so Node tests need no browser or DOM types.

## Multi-station router

`Router.layer(targets, options?)` builds a `PrinterRouter` that maps each `PrintJob` station to a `StationTarget`. A target pairs a `station` id with a `protocol` (`"escpos"` or `"starprnt"`), optional `encodeOptions`, and a `PrinterTransport` service. `print` encodes the document for the station protocol and writes it through the target transport; `printAll` prints jobs sequentially. Writes retry on `PrinterTransportError` using `options.retrySchedule` (default: two immediate retries). Encoding failures and unknown stations surface as typed `PrinterError` values.

```ts
import * as Doc from "@recipt/printer/Doc";
import * as Router from "@recipt/printer/Router";
import * as Schedule from "effect/Schedule";
import * as Transport from "@recipt/printer/Transport";

const targets: ReadonlyArray<Router.StationTarget> = [
  { station: "receipt", protocol: "escpos", transport: receiptTransport },
  { station: "kitchen", protocol: "starprnt", transport: kitchenTransport },
];

const layer = Router.layer(targets, {
  retrySchedule: Schedule.spaced("500 millis").pipe(Schedule.upTo({ times: 2 })),
});
```

Typical stations are `"receipt"`, `"kitchen"`, and `"bar"`.
