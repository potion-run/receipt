import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import type * as Doc from "./Doc.ts";
import { PrinterTransportError } from "./Error.ts";
import type { PrinterEncodeError, PrinterError } from "./Error.ts";
import * as EscPos from "./EscPos.ts";
import type { EncodeOptions } from "./EscPos.ts";
import * as StarPrnt from "./StarPrnt.ts";
import type * as Transport from "./Transport.ts";

export type StationId = string;

export type Protocol = "escpos" | "starprnt";

export interface StationTarget {
  readonly station: StationId;
  readonly protocol: Protocol;
  readonly encodeOptions?: EncodeOptions;
  readonly transport: Transport.PrinterTransport["Service"];
}

export interface PrintJob {
  readonly station: StationId;
  readonly doc: Doc.Doc;
}

export interface RouterOptions {
  readonly retrySchedule?: Schedule.Schedule<unknown, PrinterTransportError>;
}

export interface PrinterRouterService {
  readonly print: (job: PrintJob) => Effect.Effect<void, PrinterError>;
  readonly printAll: (jobs: ReadonlyArray<PrintJob>) => Effect.Effect<void, PrinterError>;
}

export class PrinterRouter extends Context.Service<PrinterRouter, PrinterRouterService>()(
  "@potion.run/receipt/printer/Router/PrinterRouter",
) {}

const defaultRetrySchedule: Schedule.Schedule<unknown, PrinterTransportError> = Schedule.recurs(2);

const encodeJob = (
  target: StationTarget,
  doc: Doc.Doc,
): Effect.Effect<Uint8Array, PrinterEncodeError> => {
  switch (target.protocol) {
    case "escpos":
      return EscPos.encode(doc, target.encodeOptions);
    case "starprnt":
      return StarPrnt.encode(doc, target.encodeOptions);
  }
};

const makeRouter = (
  targets: ReadonlyArray<StationTarget>,
  retrySchedule: Schedule.Schedule<unknown, PrinterTransportError>,
): PrinterRouterService => {
  const print = Effect.fn("PrinterRouter.print")(function* (job: PrintJob) {
    const target = Array.findFirst(targets, (candidate) => candidate.station === job.station);

    if (Option.isNone(target)) {
      return yield* PrinterTransportError.make({
        transport: "router",
        reason: `No printer station configured for "${job.station}"`,
      });
    }

    const bytes = yield* encodeJob(target.value, job.doc);

    yield* Effect.retry(target.value.transport.write(bytes), retrySchedule);
  });

  const printAll = Effect.fn("PrinterRouter.printAll")(function* (jobs: ReadonlyArray<PrintJob>) {
    yield* Effect.forEach(jobs, print, { concurrency: 1 });
  });

  return { print, printAll };
};

export const layer = (
  targets: ReadonlyArray<StationTarget>,
  options?: RouterOptions,
): Layer.Layer<PrinterRouter> => {
  const retrySchedule = options?.retrySchedule ?? defaultRetrySchedule;
  const service = PrinterRouter.of(makeRouter(targets, retrySchedule));

  return Layer.succeed(PrinterRouter, service);
};
