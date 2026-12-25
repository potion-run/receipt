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

export const layer = (config: TcpTransportConfig): Layer.Layer<Transport.PrinterTransport> => {
  const service = Transport.PrinterTransport.of({
    write: (bytes) => writeBytes(config, bytes),
  });

  return Layer.succeed(Transport.PrinterTransport, service);
};
