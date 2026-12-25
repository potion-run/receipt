import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Transport from "../Transport.ts";

export interface MemoryPrinterHandle {
  readonly jobs: Effect.Effect<ReadonlyArray<Uint8Array>>;
  readonly clear: Effect.Effect<void>;
  readonly layer: Layer.Layer<Transport.PrinterTransport>;
}

export const make = Effect.fn("MemoryPrinterTransport.make")(function* () {
  const jobs = yield* Ref.make<ReadonlyArray<Uint8Array>>(Array.empty());

  const write = Effect.fn("MemoryPrinterTransport.write")(function* (bytes: Uint8Array) {
    const copy = Uint8Array.from(bytes);

    yield* Ref.update(jobs, (current) => Array.append(current, copy));
  });

  const service = Transport.PrinterTransport.of({ write });

  return {
    jobs: Ref.get(jobs),
    clear: Ref.set(jobs, Array.empty()),
    layer: Layer.succeed(Transport.PrinterTransport, service),
  };
});
