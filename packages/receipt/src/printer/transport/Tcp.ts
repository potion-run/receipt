import * as Net from "node:net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PrinterTransportError } from "../Error.ts";
import * as Transport from "../Transport.ts";

export interface TcpTransportConfig {
  readonly host: string;
  readonly port?: number;
  readonly timeoutMs?: number;
}

const defaultPort = 9100;

const defaultTimeoutMs = 5000;

const defaultMaxBytes = 16;

const transportName = "tcp";

const resolvePort = (port?: number): number => {
  if (port === undefined || !Number.isInteger(port) || port < 1 || port > 65535) {
    return defaultPort;
  }

  return port;
};

const resolveTimeoutMs = (timeoutMs?: number): number => {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return defaultTimeoutMs;
  }

  return timeoutMs;
};

const resolveMaxBytes = (maxBytes?: number): number => {
  if (maxBytes === undefined || !Number.isFinite(maxBytes) || maxBytes <= 0) {
    return defaultMaxBytes;
  }

  return Math.trunc(maxBytes);
};

const makeError = (reason: string): PrinterTransportError =>
  PrinterTransportError.make({ transport: transportName, reason });

const makeCauseError = (reason: string, cause: Error): PrinterTransportError =>
  PrinterTransportError.make({ transport: transportName, reason, cause });

const connectSocket = (
  config: TcpTransportConfig,
): Effect.Effect<Net.Socket, PrinterTransportError> =>
  Effect.callback<Net.Socket, PrinterTransportError>((resume) => {
    const port = resolvePort(config.port);
    const socket = Net.createConnection({ host: config.host, port });
    let finished = false;

    const cleanup = () => {
      socket.removeListener("connect", onConnect);
      socket.removeListener("error", onError);
    };

    const onConnect = () => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      resume(Effect.succeed(socket));
    };

    const onError = (error: Error) => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      socket.destroy();
      resume(
        Effect.fail(
          makeCauseError(`Failed to connect to TCP printer at ${config.host}:${port}`, error),
        ),
      );
    };

    socket.once("connect", onConnect);
    socket.once("error", onError);

    return Effect.sync(() => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      socket.destroy();
    });
  });

const connectWithTimeout = Effect.fn("TcpPrinterTransport.connect")(function* (
  config: TcpTransportConfig,
) {
  const port = resolvePort(config.port);
  const timeoutMs = resolveTimeoutMs(config.timeoutMs);
  const connected = yield* Effect.timeoutOption(connectSocket(config), timeoutMs);

  if (Option.isNone(connected)) {
    return yield* makeError(`Timed out connecting to TCP printer at ${config.host}:${port}`);
  }

  return connected.value;
});

const closeSocket = (socket: Net.Socket): Effect.Effect<void> =>
  Effect.sync(() => {
    if (!socket.destroyed) {
      socket.destroy();
    }
  });

const sendBytes = (
  socket: Net.Socket,
  config: TcpTransportConfig,
  bytes: Uint8Array,
): Effect.Effect<void, PrinterTransportError> =>
  Effect.callback<void, PrinterTransportError>((resume) => {
    const port = resolvePort(config.port);
    let finished = false;

    const cleanup = () => {
      socket.removeListener("error", onError);
      socket.removeListener("close", onClose);
    };

    const onError = (error: Error) => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      resume(
        Effect.fail(
          makeCauseError(`Failed to write to TCP printer at ${config.host}:${port}`, error),
        ),
      );
    };

    const onClose = () => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      resume(Effect.void);
    };

    socket.once("error", onError);
    socket.once("close", onClose);
    socket.end(bytes, () => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      resume(Effect.void);
    });

    return Effect.sync(() => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      socket.destroy();
    });
  });

const writeBytes = Effect.fn("TcpPrinterTransport.write")(function* (
  config: TcpTransportConfig,
  bytes: Uint8Array,
) {
  const port = resolvePort(config.port);
  const timeoutMs = resolveTimeoutMs(config.timeoutMs);

  yield* Effect.scoped(
    Effect.gen(function* () {
      const socket = yield* Effect.acquireRelease(connectWithTimeout(config), closeSocket);
      const sent = yield* Effect.timeoutOption(sendBytes(socket, config, bytes), timeoutMs);

      if (Option.isNone(sent)) {
        return yield* makeError(`Timed out writing to TCP printer at ${config.host}:${port}`);
      }
    }),
  );
});

const exchangeBytes = (
  socket: Net.Socket,
  config: TcpTransportConfig,
  bytes: Uint8Array,
  maxBytes: number,
): Effect.Effect<Uint8Array, PrinterTransportError> =>
  Effect.callback<Uint8Array, PrinterTransportError>((resume) => {
    const port = resolvePort(config.port);
    const chunks: Array<number> = [];
    let finished = false;

    const cleanup = () => {
      socket.setTimeout(0);
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
      socket.removeListener("end", onEnd);
      socket.removeListener("close", onEnd);
      socket.removeListener("timeout", onTimeout);
    };

    const succeed = () => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      resume(Effect.succeed(Uint8Array.from(chunks)));
    };

    const fail = (error: Error) => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      resume(
        Effect.fail(makeCauseError(`Failed to query TCP printer at ${config.host}:${port}`, error)),
      );
    };

    const onData = (chunk: Uint8Array) => {
      if (finished) {
        return;
      }

      for (const value of chunk) {
        if (chunks.length >= maxBytes) {
          break;
        }

        chunks.push(value);
      }

      if (chunks.length >= maxBytes) {
        succeed();

        return;
      }

      socket.setTimeout(25);
    };

    const onError = (error: Error) => fail(error);
    const onEnd = () => succeed();
    const onTimeout = () => succeed();

    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("end", onEnd);
    socket.once("close", onEnd);
    socket.once("timeout", onTimeout);

    socket.write(bytes, (error) => {
      if (error === undefined || error === null || finished) {
        return;
      }

      fail(error);
    });

    return Effect.sync(() => {
      if (finished) {
        return;
      }

      finished = true;
      cleanup();
      socket.destroy();
    });
  });

const queryBytes = Effect.fn("TcpPrinterTransport.query")(function* (
  config: TcpTransportConfig,
  bytes: Uint8Array,
  maxBytes?: number,
) {
  const port = resolvePort(config.port);
  const timeoutMs = resolveTimeoutMs(config.timeoutMs);
  const limit = resolveMaxBytes(maxBytes);

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const socket = yield* Effect.acquireRelease(connectWithTimeout(config), closeSocket);

      const response = yield* Effect.timeoutOption(
        exchangeBytes(socket, config, bytes, limit),
        timeoutMs,
      );

      if (Option.isNone(response)) {
        return yield* makeError(`Timed out querying TCP printer at ${config.host}:${port}`);
      }

      return response.value;
    }),
  );
});

export const layer = (config: TcpTransportConfig): Layer.Layer<Transport.PrinterTransport> => {
  const service = Transport.PrinterTransport.of({
    write: (bytes) => writeBytes(config, bytes),
    query: (bytes, maxBytes) => queryBytes(config, bytes, maxBytes),
  });

  return Layer.succeed(Transport.PrinterTransport, service);
};
