// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off strictEffectProvide:off - tests provide layers directly at their entry points and @effect/vitest is the pinned test harness

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { TestClock } from "effect/testing";
import * as Doc from "../../src/printer/Doc.ts";
import * as PrinterError from "../../src/printer/Error.ts";
import * as Router from "../../src/printer/Router.ts";
import * as Transport from "../../src/printer/Transport.ts";
import * as Memory from "../../src/printer/transport/Memory.ts";
import * as Tcp from "../../src/printer/transport/Tcp.ts";
import * as WebSerial from "../../src/printer/transport/WebSerial.ts";
import * as WebUsb from "../../src/printer/transport/WebUsb.ts";
import { makeRecordingTransport, withTcpServer } from "./support.ts";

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
  it.effect("routes encoded documents to a memory-backed station", () =>
    Effect.gen(function* () {
      const receipt = yield* makeMemoryTransport();

      yield* Effect.gen(function* () {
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
      }).pipe(
        Effect.provide(
          Router.layer([
            {
              station: "receipt",
              protocol: "escpos",
              encodeOptions: { width: 32 },
              transport: receipt.service,
            },
          ]),
        ),
      );
    }),
  );

  it.effect("prints to multiple stations with their configured protocols", () =>
    Effect.gen(function* () {
      const receipt = yield* makeMemoryTransport();
      const kitchen = yield* makeMemoryTransport();

      yield* Effect.gen(function* () {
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
      }).pipe(
        Effect.provide(
          Router.layer([
            { station: "receipt", protocol: "escpos", transport: receipt.service },
            { station: "kitchen", protocol: "starprnt", transport: kitchen.service },
          ]),
        ),
      );
    }),
  );

  it.effect("retries transient transport failures on the configured schedule with TestClock", () =>
    Effect.gen(function* () {
      const transport = yield* makeRecordingTransport({
        write: (_bytes, attempt) =>
          attempt <= 2
            ? PrinterError.PrinterTransportError.make({
                transport: "flaky",
                reason: `Transient failure ${attempt}`,
              })
            : Effect.void,
      });

      const retrySchedule = Schedule.spaced("1 second").pipe(Schedule.upTo({ times: 2 }));

      yield* Effect.gen(function* () {
        const router = yield* Router.PrinterRouter;

        const fiber = yield* router
          .print({ station: "receipt", doc: Doc.line("Retry me") })
          .pipe(Effect.forkChild);

        yield* TestClock.adjust("1 second");
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(fiber);

        const writes = yield* transport.writes;
        expect(writes.length).toBe(3);

        for (const bytes of writes) {
          expect(asText(bytes)).toContain("Retry me");
        }
      }).pipe(
        Effect.provide(
          Router.layer([{ station: "receipt", protocol: "escpos", transport: transport.service }], {
            retrySchedule,
          }),
        ),
      );
    }),
  );

  it.effect("fails cleanly for missing stations", () =>
    Effect.gen(function* () {
      const error = yield* Effect.gen(function* () {
        const router = yield* Router.PrinterRouter;

        return yield* Effect.flip(router.print({ station: "bar", doc: Doc.line("No station") }));
      }).pipe(Effect.provide(Router.layer([])));

      expect(Schema.is(PrinterError.PrinterTransportError)(error)).toBe(true);
      expect(error._tag).toBe("PrinterTransportError");
    }),
  );

  it.effect("propagates encode errors and exhausted transport failures", () =>
    Effect.gen(function* () {
      const memory = yield* makeMemoryTransport();

      const failing = yield* makeRecordingTransport({
        write: () =>
          PrinterError.PrinterTransportError.make({
            transport: "failing",
            reason: "Printer offline",
          }),
      });

      const result = yield* Effect.gen(function* () {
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

        const writes = yield* failing.writes;

        return {
          encodeFailure,
          transportFailure,
          attempts: writes.length,
        };
      }).pipe(
        Effect.provide(
          Router.layer(
            [
              { station: "receipt", protocol: "escpos", transport: memory.service },
              { station: "bar", protocol: "starprnt", transport: failing.service },
            ],
            { retrySchedule: Schedule.recurs(1) },
          ),
        ),
      );

      expect(Schema.is(PrinterError.PrinterEncodeError)(result.encodeFailure)).toBe(true);
      expect(Schema.is(PrinterError.PrinterTransportError)(result.transportFailure)).toBe(true);
      expect(result.attempts).toBe(2);
    }),
  );
});

describe("Printer transports", () => {
  it.effect("records concurrent memory writes as byte copies and clears them", () =>
    Effect.gen(function* () {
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
    }),
  );

  it.effect("wraps structural Web Serial and Web USB byte sinks", () =>
    Effect.gen(function* () {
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

      const serialTransport = yield* Effect.provide(Transport.PrinterTransport, serialLayer);
      const usbTransport = yield* Effect.provide(Transport.PrinterTransport, usbLayer);

      const usbFailureTransport = yield* Effect.provide(
        Transport.PrinterTransport,
        usbFailureLayer,
      );

      yield* serialTransport.write(Uint8Array.from([1, 2, 3]));
      yield* usbTransport.write(Uint8Array.from([4, 5]));

      const failure = yield* Effect.flip(usbFailureTransport.write(Uint8Array.from([6])));

      expect(serialChunks.length).toBe(1);
      expect(usbChunks.length).toBe(1);
      expect(Array.fromIterable(serialChunks[0] ?? new Uint8Array())).toEqual([1, 2, 3]);
      expect(Array.fromIterable(usbChunks[0] ?? new Uint8Array())).toEqual([4, 5]);
      expect(Schema.is(PrinterError.PrinterTransportError)(failure)).toBe(true);
      expect(failure._tag).toBe("PrinterTransportError");
    }),
  );

  it.live("writes raw bytes over TCP to a local endpoint", () =>
    Effect.gen(function* () {
      const received = yield* Deferred.make<Uint8Array>();
      const payload = Uint8Array.from([0x1b, 0x40, 0x41]);

      const bytes = yield* withTcpServer(
        (socket) => {
          const chunks: Array<Uint8Array> = [];
          let total = 0;

          socket.on("error", () => undefined);

          socket.on("data", (chunk) => {
            const part = Schema.is(Schema.String)(chunk)
              ? Uint8Array.from(chunk, (character) =>
                  Option.getOrElse(Str.charCodeAt(character, 0), () => 0),
                )
              : Uint8Array.from(chunk);

            chunks.push(part);
            total += part.length;

            if (total < payload.length) {
              return;
            }

            const merged = new Uint8Array(total);
            let offset = 0;

            for (const chunkBytes of chunks) {
              merged.set(chunkBytes, offset);
              offset += chunkBytes.length;
            }

            Deferred.doneUnsafe(received, Effect.succeed(merged));
          });
        },
        (port) =>
          Effect.gen(function* () {
            const transport = yield* Effect.provide(
              Transport.PrinterTransport,
              Tcp.layer({ host: "127.0.0.1", port, timeoutMs: 2000 }),
            );

            yield* transport.write(payload);

            return yield* Deferred.await(received);
          }),
      );

      expect(Array.fromIterable(bytes)).toEqual([0x1b, 0x40, 0x41]);
    }),
  );
});
