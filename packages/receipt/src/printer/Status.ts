import * as Effect from "effect/Effect";
import { PrinterTransportError } from "./Error.ts";
import type { PrinterTransportService } from "./Transport.ts";

export const RT_STATUS_ONLINE = Uint8Array.from([0x10, 0x04, 0x01]);

export const RT_STATUS_PAPER = Uint8Array.from([0x10, 0x04, 0x04]);

export const RT_MASK_ONLINE = 8;

export const RT_MASK_PAPER = 18;

export const RT_MASK_LOWPAPER = 30;

export const RT_MASK_NOPAPER = 114;

export const modes = {
  online: RT_STATUS_ONLINE,
  paper: RT_STATUS_PAPER,
} as const;

export type PaperStatus = "adequate" | "low" | "out";

export const decodeOnlineStatus = (bytes: Uint8Array): boolean => {
  const status = bytes[0];

  if (status === undefined) {
    return false;
  }

  return (status & RT_MASK_ONLINE) === 0;
};

export const decodePaperStatus = (bytes: Uint8Array): PaperStatus => {
  const status = bytes[0];

  if (status === undefined) {
    return "adequate";
  }

  if ((status & RT_MASK_NOPAPER) === RT_MASK_NOPAPER) {
    return "out";
  }

  if ((status & RT_MASK_LOWPAPER) === RT_MASK_LOWPAPER) {
    return "low";
  }

  if ((status & RT_MASK_PAPER) === RT_MASK_PAPER) {
    return "adequate";
  }

  return "out";
};

export const queryStatus = Effect.fn("EscPosStatus.queryStatus")(function* (
  transport: PrinterTransportService,
  mode: Uint8Array,
): Effect.fn.Return<Uint8Array, PrinterTransportError> {
  if (transport.query !== undefined) {
    return yield* transport.query(mode, 16);
  }

  if (transport.read !== undefined) {
    yield* transport.write(mode);

    return yield* transport.read(16);
  }

  return yield* PrinterTransportError.make({
    transport: "status",
    reason: "unsupported read",
  });
});

export const isOnline = Effect.fn("EscPosStatus.isOnline")(function* (
  transport: PrinterTransportService,
): Effect.fn.Return<boolean, PrinterTransportError> {
  const status = yield* queryStatus(transport, RT_STATUS_ONLINE);

  return decodeOnlineStatus(status);
});

export const paperStatus = Effect.fn("EscPosStatus.paperStatus")(function* (
  transport: PrinterTransportService,
): Effect.fn.Return<PaperStatus, PrinterTransportError> {
  const status = yield* queryStatus(transport, RT_STATUS_PAPER);

  return decodePaperStatus(status);
});
