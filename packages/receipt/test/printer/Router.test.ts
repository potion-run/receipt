// SAFETY: @effect-diagnostics nodeBuiltinImport:off strictEffectProvide:off - tests provide layers directly at their entry points and bind a local node:net server to verify raw socket output

import * as Net from "node:net";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vitest";
import * as Doc from "../../src/printer/Doc.ts";
import * as PrinterError from "../../src/printer/Error.ts";
import * as Router from "../../src/printer/Router.ts";
import * as Transport from "../../src/printer/Transport.ts";
import * as Memory from "../../src/printer/transport/Memory.ts";
import * as Tcp from "../../src/printer/transport/Tcp.ts";
import * as WebSerial from "../../src/printer/transport/WebSerial.ts";
import * as WebUsb from "../../src/printer/transport/WebUsb.ts";

const asText = (bytes: Uint8Array): string => {
  let text = "";

  for (const byte of bytes) {
    text += String.fromCharCode(byte);
  }

  return text;
};

const makeMemoryTransport = (): Effect.Effect<{
  readonly handle: Memory.MemoryPrinterHandle;
  readonly service: Transport.PrinterTransportService;
}> =>
  Effect.gen(function* () {
    const handle = yield* Memory.make();
    const service = yield* Effect.provide(Transport.PrinterTransport, handle.layer);

    return { handle, service };
  });

describe("PrinterRouter", () => {
  it("routes encoded documents to a memory-backed station", () => {
    const receipt = Effect.runSync(makeMemoryTransport());

    const routerLayer = Router.layer([
      {
        station: "receipt",
        protocol: "escpos",
        encodeOptions: { width: 32 },
        transport: receipt.service,
      },
    ]);

    const program = Effect.gen(function* () {
      const router = yield* Router.PrinterRouter;

      yield* router.print({ station: "receipt", doc: Doc.line("Order #1") });

      const jobs = yield* receipt.handle.jobs;
      expect(jobs.length).toBe(1);

      const bytes = jobs[0] ?? new Uint8Array();
      expect(bytes[0]).toBe(0x1b);
      expect(bytes[1]).toBe(0x40);
      expect(asText(bytes)).toContain("Order #1");

      yield* receipt.handle.clear;

      const cleared = yield* receipt.handle.jobs;
      expect(cleared.length).toBe(0);
    });

    Effect.runSync(Effect.provide(program, routerLayer));
  });

  it("prints to multiple stations with their configured protocols", () => {
    const receipt = Effect.runSync(makeMemoryTransport());
    const kitchen = Effect.runSync(makeMemoryTransport());

    const routerLayer = Router.layer([
      { station: "receipt", protocol: "escpos", transport: receipt.service },
      { station: "kitchen", protocol: "starprnt", transport: kitchen.service },
    ]);

    const program = Effect.gen(function* () {
      const router = yield* Router.PrinterRouter;

      yield* router.printAll([
        { station: "receipt", doc: Doc.line("Guest check") },
        { station: "kitchen", doc: Doc.line("Fire mains") },
      ]);

      const receiptJobs = yield* receipt.handle.jobs;
      const kitchenJobs = yield* kitchen.handle.jobs;
      expect(receiptJobs.length).toBe(1);
      expect(kitchenJobs.length).toBe(1);

      const receiptBytes = receiptJobs[0] ?? new Uint8Array();
      const kitchenBytes = kitchenJobs[0] ?? new Uint8Array();

      expect(asText(receiptBytes)).toContain("Guest check");
      expect(asText(kitchenBytes)).toContain("Fire mains");
      expect(kitchenBytes[0]).toBe(0x1b);
      expect(kitchenBytes[1]).toBe(0x40);
      expect(kitchenBytes[2]).toBe(0x18);
    });

    Effect.runSync(Effect.provide(program, routerLayer));
  });

  it("retries transient transport failures on the configured schedule with TestClock", () => {
    const attempts = Ref.makeUnsafe(0);
    const received = Ref.makeUnsafe<ReadonlyArray<Uint8Array>>(Array.empty());

    const transport: Transport.PrinterTransportService = {
      write: Effect.fn("FlakyTransport.write")(function* (bytes: Uint8Array) {
        const attempt = yield* Ref.updateAndGet(attempts, (count) => count + 1);

        if (attempt <= 2) {
          return yield* PrinterError.PrinterTransportError.make({
            transport: "flaky",
            reason: `Transient failure ${attempt}`,
          });
        }

        yield* Ref.update(received, (jobs) => Array.append(jobs, Uint8Array.from(bytes)));
      }),
    };

    const retrySchedule = Schedule.spaced("1 second").pipe(Schedule.upTo({ times: 2 }));

    const routerLayer = Router.layer([{ station: "receipt", protocol: "escpos", transport }], {
      retrySchedule,
    });

    const program = Effect.gen(function* () {
      const router = yield* Router.PrinterRouter;

      const fiber = yield* router
        .print({ station: "receipt", doc: Doc.line("Retry me") })
        .pipe(Effect.forkChild);

      yield* TestClock.adjust("1 second");
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(fiber);

      return {
        attempts: yield* Ref.get(attempts),
        received: yield* Ref.get(received),
      };
    });

    return Effect.runPromise(Effect.provide(program, [routerLayer, TestClock.layer()])).then(
      (result) => {
        expect(result.attempts).toBe(3);
        expect(result.received.length).toBe(1);
        expect(asText(result.received[0] ?? new Uint8Array())).toContain("Retry me");
      },
    );
  });

  it("fails cleanly for missing stations", () => {
    const program = Effect.gen(function* () {
      const router = yield* Router.PrinterRouter;

      return yield* Effect.flip(router.print({ station: "bar", doc: Doc.line("No station") }));
    });

    const error = Effect.runSync(Effect.provide(program, Router.layer([])));
    expect(Schema.is(PrinterError.PrinterTransportError)(error)).toBe(true);
    expect(error._tag).toBe("PrinterTransportError");
  });

  it("propagates encode errors and exhausted transport failures", () => {
    const memory = Effect.runSync(makeMemoryTransport());
    const attempts = Ref.makeUnsafe(0);

    const failing: Transport.PrinterTransportService = {
      write: Effect.fn("FailingTransport.write")(function* () {
        yield* Ref.update(attempts, (count) => count + 1);

        return yield* PrinterError.PrinterTransportError.make({
          transport: "failing",
          reason: "Printer offline",
        });
      }),
    };

    const routerLayer = Router.layer(
      [
        { station: "receipt", protocol: "escpos", transport: memory.service },
        { station: "bar", protocol: "starprnt", transport: failing },
      ],
      { retrySchedule: Schedule.recurs(1) },
    );

    const program = Effect.gen(function* () {
      const router = yield* Router.PrinterRouter;

      const encodeFailure = yield* Effect.flip(
        router.print({
          station: "receipt",
          doc: Doc.barcode("not-digits", { symbology: "ean13" }),
        }),
      );

      const jobs = yield* memory.handle.jobs;
      expect(jobs.length).toBe(0);

      const transportFailure = yield* Effect.flip(
        router.print({ station: "bar", doc: Doc.line("Retry exhausted") }),
      );

      return {
        encodeFailure,
        transportFailure,
        attempts: yield* Ref.get(attempts),
      };
    });

    const result = Effect.runSync(Effect.provide(program, routerLayer));
    expect(Schema.is(PrinterError.PrinterEncodeError)(result.encodeFailure)).toBe(true);
    expect(Schema.is(PrinterError.PrinterTransportError)(result.transportFailure)).toBe(true);
    expect(result.attempts).toBe(2);
  });
});

describe("Printer transports", () => {
  it("records concurrent memory writes as byte copies and clears them", () => {
    const program = Effect.gen(function* () {
      const handle = yield* Memory.make();
      const transport = yield* Effect.provide(Transport.PrinterTransport, handle.layer);
      const payloads = Array.map([1, 2, 3, 4, 5, 6], (id) => Uint8Array.from([id, id + 10]));

      yield* Effect.forEach(payloads, (bytes) => transport.write(bytes), {
        concurrency: payloads.length,
      });

      const jobs = yield* handle.jobs;
      const recorded = Array.map(jobs, (job) => job[0] ?? 0);
      expect(jobs.length).toBe(payloads.length);
      expect(new Set(recorded).size).toBe(payloads.length);

      const input = Uint8Array.from([9, 8, 7]);
      yield* transport.write(input);
      input[0] = 0;

      const withCopy = yield* handle.jobs;
      const copied = withCopy[withCopy.length - 1] ?? new Uint8Array();
      expect(Array.fromIterable(copied)).toEqual([9, 8, 7]);

      yield* handle.clear;

      const cleared = yield* handle.jobs;
      expect(cleared.length).toBe(0);
    });

    Effect.runSync(program);
  });

  it("wraps structural Web Serial and Web USB byte sinks", () => {
    const serialChunks: Array<Uint8Array> = [];

    const serialLayer = WebSerial.layer({
      write: (bytes) => {
        serialChunks.push(Uint8Array.from(bytes));

        return Promise.resolve();
      },
    });

    const usbChunks: Array<Uint8Array> = [];

    const usbLayer = WebUsb.layer({
      write: (bytes) => {
        usbChunks.push(Uint8Array.from(bytes));

        return Promise.resolve();
      },
    });

    const usbFailureLayer = WebUsb.layer({
      write: () => Promise.reject(new Error("Web USB device disconnected")),
    });

    const program = Effect.gen(function* () {
      const serialTransport = yield* Effect.provide(Transport.PrinterTransport, serialLayer);
      const usbTransport = yield* Effect.provide(Transport.PrinterTransport, usbLayer);

      const usbFailureTransport = yield* Effect.provide(
        Transport.PrinterTransport,
        usbFailureLayer,
      );

      yield* serialTransport.write(Uint8Array.from([1, 2, 3]));
      yield* usbTransport.write(Uint8Array.from([4, 5]));

      const failure = yield* Effect.flip(usbFailureTransport.write(Uint8Array.from([6])));

      return failure;
    });

    return Effect.runPromise(program).then((failure) => {
      expect(serialChunks.length).toBe(1);
      expect(usbChunks.length).toBe(1);
      expect(Array.fromIterable(serialChunks[0] ?? new Uint8Array())).toEqual([1, 2, 3]);
      expect(Array.fromIterable(usbChunks[0] ?? new Uint8Array())).toEqual([4, 5]);
      expect(Schema.is(PrinterError.PrinterTransportError)(failure)).toBe(true);
      expect(failure._tag).toBe("PrinterTransportError");
    });
  });

  it("writes raw bytes over TCP to a local endpoint", () => {
    const program = Effect.gen(function* () {
      const received = yield* Deferred.make<Uint8Array>();
      const payload = Uint8Array.from([0x1b, 0x40, 0x41]);

      const server = yield* Effect.acquireRelease(
        Effect.callback<Net.Server, PrinterError.PrinterTransportError>((resume) => {
          const server = Net.createServer((socket) => {
            const chunks: Array<Uint8Array> = [];
            let total = 0;

            socket.on("error", () => undefined);

            socket.on("data", (chunk) => {
              const bytes = Schema.is(Schema.String)(chunk)
                ? Uint8Array.from(chunk, (character) =>
                    Option.getOrElse(Str.charCodeAt(character, 0), () => 0),
                  )
                : Uint8Array.from(chunk);

              chunks.push(bytes);
              total += bytes.length;

              if (total < payload.length) {
                return;
              }

              const merged = new Uint8Array(total);
              let offset = 0;

              for (const part of chunks) {
                merged.set(part, offset);
                offset += part.length;
              }

              Deferred.doneUnsafe(received, Effect.succeed(merged));
            });
          });

          server.once("error", (error: Error) =>
            resume(
              Effect.fail(
                PrinterError.PrinterTransportError.make({
                  transport: "tcp-test",
                  reason: "TCP test server failed",
                  cause: error,
                }),
              ),
            ),
          );
          server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));

          return Effect.sync(() => {
            if (server.listening) {
              server.close();
            }
          });
        }),
        (server) =>
          Effect.sync(() => {
            if (server.listening) {
              server.close();
            }
          }),
      );

      const address = server.address();

      if (address === null || Schema.is(Schema.String)(address)) {
        return yield* PrinterError.PrinterTransportError.make({
          transport: "tcp-test",
          reason: "TCP test server did not bind an address",
        });
      }

      const transport = yield* Effect.provide(
        Transport.PrinterTransport,
        Tcp.layer({ host: "127.0.0.1", port: address.port, timeoutMs: 2000 }),
      );

      yield* transport.write(payload);

      const bytes = yield* Deferred.await(received);

      return Array.fromIterable(bytes);
    });

    return Effect.runPromise(program.pipe(Effect.scoped)).then((bytes) => {
      expect(bytes).toEqual([0x1b, 0x40, 0x41]);
    });
  });
});
