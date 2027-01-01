// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off strictEffectProvide:off - tests provide layers directly at their entry points and @effect/vitest is the pinned test harness

import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as PrinterError from "../../src/printer/Error.ts";
import * as Status from "../../src/printer/Status.ts";
import * as Transport from "../../src/printer/Transport.ts";
import * as Tcp from "../../src/printer/transport/Tcp.ts";
import { makeFakeTransport, makeRecordingTransport, withTcpServer } from "./support.ts";

describe("EscPos status decoding", () => {
  it("decodes online status bytes", () => {
    expect(Status.decodeOnlineStatus(new Uint8Array(0))).toBe(false);
    expect(Status.decodeOnlineStatus(Uint8Array.from([0x00]))).toBe(true);
    expect(Status.decodeOnlineStatus(Uint8Array.from([0x08]))).toBe(false);
    expect(Status.decodeOnlineStatus(Uint8Array.from([0x18]))).toBe(false);
  });

  it("decodes paper status bytes with python-escpos semantics", () => {
    expect(Status.decodePaperStatus(new Uint8Array(0))).toBe("adequate");
    expect(Status.decodePaperStatus(Uint8Array.from([0x72]))).toBe("out");
    expect(Status.decodePaperStatus(Uint8Array.from([0x1e]))).toBe("low");
    expect(Status.decodePaperStatus(Uint8Array.from([0x12]))).toBe("adequate");
    expect(Status.decodePaperStatus(Uint8Array.from([0x00]))).toBe("out");
  });
});

describe("EscPos status queries", () => {
  it.effect("prefers query and passes the mode with a 16 byte cap", () =>
    Effect.gen(function* () {
      const transport = yield* makeRecordingTransport({
        query: (bytes, _attempt, maxBytes) =>
          Effect.succeed(
            maxBytes === 16 && bytes[2] === 0x01
              ? Uint8Array.from([0x00])
              : Uint8Array.from([0x1e]),
          ),
      });

      const online = yield* Status.isOnline(transport.service);
      const paper = yield* Status.paperStatus(transport.service);

      expect({ online, paper }).toEqual({ online: true, paper: "low" });

      const calls = yield* transport.calls;
      expect(calls).toEqual([
        { method: "query", bytes: Uint8Array.from([0x10, 0x04, 0x01]), maxBytes: 16 },
        { method: "query", bytes: Uint8Array.from([0x10, 0x04, 0x04]), maxBytes: 16 },
      ]);
    }),
  );

  it.effect("falls back to write then read when only read is defined", () =>
    Effect.gen(function* () {
      const transport = yield* makeRecordingTransport({
        read: (_attempt, maxBytes) =>
          Effect.succeed(maxBytes === 16 ? Uint8Array.from([0x12]) : Uint8Array.from([0x00])),
      });

      const paper = yield* Status.paperStatus(transport.service);

      expect(paper).toBe("adequate");

      const calls = yield* transport.calls;
      expect(calls).toEqual([
        { method: "write", bytes: Uint8Array.from([0x10, 0x04, 0x04]) },
        { method: "read", maxBytes: 16 },
      ]);
    }),
  );

  it.effect("fails when the transport supports neither query nor read", () =>
    Effect.gen(function* () {
      const transport = makeFakeTransport();
      const error = yield* Effect.flip(Status.isOnline(transport));

      expect(Schema.is(PrinterError.PrinterTransportError)(error)).toBe(true);
      expect(error.transport).toBe("status");
      expect(error.reason).toBe("unsupported read");
    }),
  );

  it.effect("maps query errors through the transport", () =>
    Effect.gen(function* () {
      const transport = makeFakeTransport({
        query: () =>
          PrinterError.PrinterTransportError.make({
            transport: "custom",
            reason: "no answer",
          }),
      });

      const error = yield* Effect.flip(Status.paperStatus(transport));

      expect(error.transport).toBe("custom");
      expect(error.reason).toBe("no answer");
    }),
  );
});

const replyForRequest = (request: Uint8Array): Uint8Array => {
  if (request[2] === 0x01) {
    return Uint8Array.from([0x00]);
  }

  return Uint8Array.from([0x1e]);
};

describe("EscPos TCP status transport", () => {
  it.live("queries online and paper status over TCP", () =>
    Effect.gen(function* () {
      const result = yield* withTcpServer(
        (socket, requests) => {
          socket.once("data", (chunk: Uint8Array) => {
            const request = Uint8Array.from(chunk);
            requests.push(request);
            socket.write(replyForRequest(request));
          });
        },
        (port, requests) =>
          Effect.gen(function* () {
            const transport = yield* Effect.provide(
              Transport.PrinterTransport,
              Tcp.layer({ host: "127.0.0.1", port, timeoutMs: 2000 }),
            );

            const online = yield* Status.isOnline(transport);
            const paper = yield* Status.paperStatus(transport);

            return { online, paper, requests };
          }),
      );

      expect(result.online).toBe(true);
      expect(result.paper).toBe("low");
      expect(Array.map(result.requests, (request) => [...request])).toEqual([
        [0x10, 0x04, 0x01],
        [0x10, 0x04, 0x04],
      ]);
    }),
  );

  it.live("caps query responses at maxBytes", () =>
    Effect.gen(function* () {
      const bytes = yield* withTcpServer(
        (socket) => {
          socket.once("data", () => {
            socket.write(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
          });
        },
        (port) =>
          Effect.gen(function* () {
            const transport = yield* Effect.provide(
              Transport.PrinterTransport,
              Tcp.layer({ host: "127.0.0.1", port, timeoutMs: 2000 }),
            );

            const query = transport.query;

            if (query === undefined) {
              return yield* Effect.die("TCP transport is missing query");
            }

            return yield* query(Status.modes.online, 4);
          }),
      );

      expect([...bytes]).toEqual([1, 2, 3, 4]);
    }),
  );

  it.live("times out unresponsive TCP status queries", () =>
    Effect.gen(function* () {
      const error = yield* withTcpServer(
        () => {},
        (port) =>
          Effect.gen(function* () {
            const transport = yield* Effect.provide(
              Transport.PrinterTransport,
              Tcp.layer({ host: "127.0.0.1", port, timeoutMs: 50 }),
            );

            return yield* Effect.flip(Status.isOnline(transport));
          }),
      );

      expect(error._tag).toBe("PrinterTransportError");
      expect(error.transport).toBe("tcp");
      expect(error.reason).toContain("Timed out");
    }),
  );
});
