import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { PrinterTransportError } from "./Error.ts";

export interface PrinterTransportService {
  readonly write: (bytes: Uint8Array) => Effect.Effect<void, PrinterTransportError>;
}

export class PrinterTransport extends Context.Service<PrinterTransport, PrinterTransportService>()(
  "@potion.run/receipt/printer/Transport/PrinterTransport",
) {}
