import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { PrinterTransportError } from "./Error.ts";

export interface PrinterTransportService {
  readonly write: (bytes: Uint8Array) => Effect.Effect<void, PrinterTransportError>;
  readonly read?: (maxBytes?: number) => Effect.Effect<Uint8Array, PrinterTransportError>;
  readonly query?: (
    bytes: Uint8Array,
    maxBytes?: number,
  ) => Effect.Effect<Uint8Array, PrinterTransportError>;
}

export class PrinterTransport extends Context.Service<PrinterTransport, PrinterTransportService>()(
  "@potion.run/receipt/printer/Transport/PrinterTransport",
) {}
