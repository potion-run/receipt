// SAFETY: @effect-diagnostics nodeBuiltinImport:off - test helper binds a local node:net server

import * as Net from "node:net";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as PrinterError from "../../src/printer/Error.ts";
import type * as Transport from "../../src/printer/Transport.ts";

export type RecordedTransportCall =
  | { readonly method: "write"; readonly bytes: Uint8Array }
  | { readonly method: "read"; readonly maxBytes?: number }
  | { readonly method: "query"; readonly bytes: Uint8Array; readonly maxBytes?: number };

export interface RecordingTransportOptions {
  readonly write?: (
    bytes: Uint8Array,
    attempt: number,
  ) => Effect.Effect<void, PrinterError.PrinterTransportError>;
  readonly read?: (
    attempt: number,
    maxBytes?: number,
  ) => Effect.Effect<Uint8Array, PrinterError.PrinterTransportError>;
  readonly query?: (
    bytes: Uint8Array,
    attempt: number,
    maxBytes?: number,
  ) => Effect.Effect<Uint8Array, PrinterError.PrinterTransportError>;
}

export interface RecordingTransport {
  readonly service: Transport.PrinterTransportService;
  readonly calls: Effect.Effect<ReadonlyArray<RecordedTransportCall>>;
  readonly writes: Effect.Effect<ReadonlyArray<Uint8Array>>;
}

export const makeFakeTransport = (
  overrides: Partial<Transport.PrinterTransportService> = {},
): Transport.PrinterTransportService => ({
  ...overrides,
  write: overrides.write ?? (() => Effect.void),
});

export const makeRecordingTransport = (
  options: RecordingTransportOptions = {},
): Effect.Effect<RecordingTransport> =>
  Effect.gen(function* () {
    const calls = yield* Ref.make<ReadonlyArray<RecordedTransportCall>>(Array.empty());
    const writeCount = yield* Ref.make(0);
    const readCount = yield* Ref.make(0);
    const queryCount = yield* Ref.make(0);

    const write = Effect.fn("RecordingTransport.write")(function* (bytes: Uint8Array) {
      const attempt = yield* Ref.updateAndGet(writeCount, (count) => count + 1);

      yield* Ref.update(calls, (current) =>
        Array.append(current, { method: "write", bytes: Uint8Array.from(bytes) }),
      );

      if (options.write !== undefined) {
        yield* options.write(bytes, attempt);
      }
    });

    const read = Effect.fn("RecordingTransport.read")(function* (maxBytes?: number) {
      const attempt = yield* Ref.updateAndGet(readCount, (count) => count + 1);

      yield* Ref.update(calls, (current) => Array.append(current, { method: "read", maxBytes }));

      if (options.read === undefined) {
        return Uint8Array.from([]);
      }

      return yield* options.read(attempt, maxBytes);
    });

    const query = Effect.fn("RecordingTransport.query")(function* (
      bytes: Uint8Array,
      maxBytes?: number,
    ) {
      const attempt = yield* Ref.updateAndGet(queryCount, (count) => count + 1);

      yield* Ref.update(calls, (current) =>
        Array.append(current, { method: "query", bytes: Uint8Array.from(bytes), maxBytes }),
      );

      if (options.query === undefined) {
        return Uint8Array.from([]);
      }

      return yield* options.query(bytes, attempt, maxBytes);
    });

    const makeService = (): Transport.PrinterTransportService => {
      if (options.read !== undefined && options.query !== undefined) {
        return { write, read, query };
      }

      if (options.read !== undefined) {
        return { write, read };
      }

      if (options.query !== undefined) {
        return { write, query };
      }

      return { write };
    };

    return {
      service: makeService(),
      calls: Ref.get(calls),
      writes: Effect.map(Ref.get(calls), (recorded) =>
        Array.flatMap(recorded, (call) => (call.method === "write" ? [call.bytes] : [])),
      ),
    };
  });

export const withTcpServer = <A, E>(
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
