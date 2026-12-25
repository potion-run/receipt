import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PrinterTransportError } from "../Error.ts";
import * as Transport from "../Transport.ts";

export interface WritableByteSink {
  readonly write: (bytes: Uint8Array) => Promise<void>;
}

const transportName = "webserial";

const writeToSink =
  (sink: WritableByteSink) =>
  (bytes: Uint8Array): Effect.Effect<void, PrinterTransportError> =>
    Effect.tryPromise({
      try: () => sink.write(bytes),
      catch: (cause) =>
        PrinterTransportError.make({
          transport: transportName,
          reason: "Web Serial write failed",
          cause,
        }),
    });

export const layer = (sink: WritableByteSink): Layer.Layer<Transport.PrinterTransport> => {
  const service = Transport.PrinterTransport.of({
    write: writeToSink(sink),
  });

  return Layer.succeed(Transport.PrinterTransport, service);
};
