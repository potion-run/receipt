// SAFETY: @effect-diagnostics nodeBuiltinImport:off strictEffectProvide:off - a local node:net server verifies TCP status queries and layers are provided directly

import * as Net from "node:net";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as PrinterError from "../../src/printer/Error.ts";
import * as Status from "../../src/printer/Status.ts";
import * as Transport from "../../src/printer/Transport.ts";
import * as Tcp from "../../src/printer/transport/Tcp.ts";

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
  it("prefers query and passes the mode with a 16 byte cap", () => {
    const calls: Array<{ readonly bytes: ReadonlyArray<number>; readonly maxBytes?: number }> = [];

    const transport: Transport.PrinterTransportService = {
      write: () => Effect.void,
      query: (bytes, maxBytes) => {
        calls.push({ bytes: [...bytes], maxBytes });

        return Effect.succeed(
          maxBytes === 16 && bytes[2] === 0x01 ? Uint8Array.from([0x00]) : Uint8Array.from([0x1e]),
        );
      },
    };

    const result = Effect.runSync(
      Effect.gen(function* () {
        const online = yield* Status.isOnline(transport);
        const paper = yield* Status.paperStatus(transport);

        return { online, paper };
      }),
    );

    expect(result).toEqual({ online: true, paper: "low" });
    expect(calls).toEqual([
      { bytes: [0x10, 0x04, 0x01], maxBytes: 16 },
      { bytes: [0x10, 0x04, 0x04], maxBytes: 16 },
    ]);
  });

  it("falls back to write then read when only read is defined", () => {
    const events: Array<ReadonlyArray<number | string>> = [];

    const transport: Transport.PrinterTransportService = {
      write: (bytes) => {
        events.push(["write", ...bytes]);

        return Effect.void;
      },
      read: (maxBytes) => {
        events.push(["read", maxBytes ?? 0]);

        return Effect.succeed(Uint8Array.from([0x12]));
      },
    };

    const paper = Effect.runSync(Status.paperStatus(transport));

    expect(paper).toBe("adequate");
    expect(events).toEqual([
      ["write", 0x10, 0x04, 0x04],
      ["read", 16],
    ]);
  });

  it("fails when the transport supports neither query nor read", () => {
    const transport: Transport.PrinterTransportService = {
      write: () => Effect.void,
    };

    const error = Effect.runSync(Status.isOnline(transport).pipe(Effect.flip));

    expect(Schema.is(PrinterError.PrinterTransportError)(error)).toBe(true);
    expect(error.transport).toBe("status");
    expect(error.reason).toBe("unsupported read");
  });

  it("maps query errors through the transport", () => {
    const transport: Transport.PrinterTransportService = {
      write: () => Effect.void,
      query: () =>
        PrinterError.PrinterTransportError.make({
          transport: "custom",
          reason: "no answer",
        }),
    };

    const error = Effect.runSync(Status.paperStatus(transport).pipe(Effect.flip));

    expect(error.transport).toBe("custom");
    expect(error.reason).toBe("no answer");
  });
});

const withTcpServer = <A, E>(
  handler: (socket: Net.Socket, requests: Array<Uint8Array>) => void,
  use: (port: number, requests: Array<Uint8Array>) => Effect.Effect<A, E>,
): Effect.Effect<A, E | PrinterError.PrinterTransportError> => {
  const requests: Array<Uint8Array> = [];

  return Effect.scoped(
    Effect.gen(function* () {
      const server = yield* Effect.acquireRelease(
        Effect.callback<Net.Server, PrinterError.PrinterTransportError>((resume) => {
          const created = Net.createServer((socket) => handler(socket, requests));

          created.once("error", (error: Error) =>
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
          created.listen(0, "127.0.0.1", () => resume(Effect.succeed(created)));

          return Effect.sync(() => {
            if (created.listening) {
              created.close();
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

      return yield* use(address.port, requests);
    }),
  );
};

const replyForRequest = (request: Uint8Array): Uint8Array => {
  if (request[2] === 0x01) {
    return Uint8Array.from([0x00]);
  }

  return Uint8Array.from([0x1e]);
};

describe("EscPos TCP status transport", () => {
  it("queries online and paper status over TCP", () => {
    const handler = (socket: Net.Socket, requests: Array<Uint8Array>) => {
      socket.once("data", (chunk: Uint8Array) => {
        const request = Uint8Array.from(chunk);
        requests.push(request);
        socket.write(replyForRequest(request));
      });
    };

    const program = withTcpServer(handler, (port, requests) =>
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

    return Effect.runPromise(program).then((result) => {
      expect(result.online).toBe(true);
      expect(result.paper).toBe("low");
      expect(Array.map(result.requests, (request) => [...request])).toEqual([
        [0x10, 0x04, 0x01],
        [0x10, 0x04, 0x04],
      ]);
    });
  });

  it("caps query responses at maxBytes", () => {
    const handler = (socket: Net.Socket) => {
      socket.once("data", () => {
        socket.write(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]));
      });
    };

    const program = withTcpServer(handler, (port) =>
      Effect.gen(function* () {
        const transport = yield* Effect.provide(
          Transport.PrinterTransport,
          Tcp.layer({ host: "127.0.0.1", port, timeoutMs: 2000 }),
        );

        const query = transport.query;

        if (query === undefined) {
          return yield* Effect.die("TCP transport is missing query");
        }

        const bytes = yield* query(Status.modes.online, 4);

        return [...bytes];
      }),
    );

    return Effect.runPromise(program).then((bytes) => {
      expect(bytes).toEqual([1, 2, 3, 4]);
    });
  });

  it("times out unresponsive TCP status queries", () => {
    const handler = () => {};

    const program = withTcpServer(handler, (port) =>
      Effect.gen(function* () {
        const transport = yield* Effect.provide(
          Transport.PrinterTransport,
          Tcp.layer({ host: "127.0.0.1", port, timeoutMs: 50 }),
        );

        return yield* Effect.flip(Status.isOnline(transport));
      }),
    );

    return Effect.runPromise(program).then((error) => {
      expect(error._tag).toBe("PrinterTransportError");
      expect(error.transport).toBe("tcp");
      expect(error.reason).toContain("Timed out");
    });
  });
});
