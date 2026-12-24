// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/sql is pinned by the workspace catalog for SQLite and Postgres adapters
import * as Model from "@recipt/core/Model";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as CheckStore from "./CheckStore.ts";
import * as ReceiptStore from "./ReceiptStore.ts";

const PricingStateJson = Model.PricingState.pipe(Schema.toCodecJson, Schema.fromJsonString);

const ReceiptSnapshotJson = Model.ReceiptSnapshot.pipe(Schema.toCodecJson, Schema.fromJsonString);

const InsertedRowCodec = Schema.Struct({
  id: Schema.String,
});

const CheckRowCodec = Schema.Struct({
  id: Schema.String,
  version: Schema.Int,
  state: Schema.String,
});

type CheckRow = typeof CheckRowCodec.Type;

const CheckVersionRowCodec = Schema.Struct({
  version: Schema.Int,
});

const ReceiptRowCodec = Schema.Struct({
  id: Schema.String,
  snapshot: Schema.String,
});

type ReceiptRow = typeof ReceiptRowCodec.Type;

const encodePricingState = (state: Model.PricingState): Effect.Effect<string> =>
  Schema.encodeEffect(PricingStateJson)(state).pipe(Effect.orDie);

const decodePricingState = (encoded: string): Effect.Effect<Model.PricingState> =>
  Schema.decodeEffect(PricingStateJson)(encoded).pipe(Effect.orDie);

const encodeReceiptSnapshot = (snapshot: Model.ReceiptSnapshot): Effect.Effect<string> =>
  Schema.encodeEffect(ReceiptSnapshotJson)(snapshot).pipe(Effect.orDie);

const decodeReceiptSnapshot = (encoded: string): Effect.Effect<Model.ReceiptSnapshot> =>
  Schema.decodeEffect(ReceiptSnapshotJson)(encoded).pipe(Effect.orDie);

const decodeCheckRow = (row: CheckRow): Effect.Effect<CheckStore.CheckRecord> =>
  Effect.map(decodePricingState(row.state), (state) =>
    CheckStore.CheckRecord.make({
      id: row.id,
      version: Number(row.version),
      state,
    }),
  );

const decodeReceiptRow = (row: ReceiptRow): Effect.Effect<ReceiptStore.ReceiptRecord> =>
  Effect.map(decodeReceiptSnapshot(row.snapshot), (snapshot) =>
    ReceiptStore.ReceiptRecord.make({
      id: row.id,
      snapshot,
    }),
  );

export const makeCheckStore: Effect.Effect<
  CheckStore.CheckStoreService,
  SqlError,
  SqlClient.SqlClient
> = Effect.gen(function* () {
  const sql = (yield* SqlClient.SqlClient).withoutTransforms();
  const table = sql("recipt_checks");

  yield* sql`
    CREATE TABLE IF NOT EXISTS ${table} (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      state TEXT NOT NULL
    )
  `;

  const create = Effect.fn("Sql.CheckStore.create")(function* (
    id: string,
    state: Model.PricingState,
  ) {
    const encoded = yield* encodePricingState(state);
    const decoded = yield* decodePricingState(encoded);

    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: InsertedRowCodec,
      execute: () =>
        sql`
          INSERT INTO ${table} (id, version, state)
          VALUES (${id}, 1, ${encoded})
          ON CONFLICT (id) DO NOTHING
          RETURNING id
        `,
    })(undefined).pipe(Effect.orDie);

    if (rows.length === 0) {
      return yield* CheckStore.CheckAlreadyExistsError.make({ checkId: id });
    }

    return CheckStore.CheckRecord.make({ id, version: 1, state: decoded });
  });

  const get = Effect.fn("Sql.CheckStore.get")(function* (id: string) {
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: CheckRowCodec,
      execute: () =>
        sql`
          SELECT id, version, state FROM ${table} WHERE id = ${id}
        `,
    })(undefined).pipe(Effect.orDie);

    if (rows.length === 0) {
      return yield* CheckStore.CheckNotFoundError.make({ checkId: id });
    }

    return yield* decodeCheckRow(rows[0]);
  });

  const list = Effect.gen(function* () {
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: CheckRowCodec,
      execute: () =>
        sql`
          SELECT id, version, state FROM ${table} ORDER BY id
        `,
    })(undefined).pipe(Effect.orDie);

    return yield* Effect.forEach(rows, decodeCheckRow, { concurrency: 1 });
  }).pipe(Effect.withSpan("Sql.CheckStore.list"));

  const update = Effect.fn("Sql.CheckStore.update")(function* (
    id: string,
    expectedVersion: number,
    state: Model.PricingState,
  ) {
    const encoded = yield* encodePricingState(state);

    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const updated = yield* SqlSchema.findAll({
            Request: Schema.Void,
            Result: CheckRowCodec,
            execute: () =>
              sql`
                UPDATE ${table}
                SET version = version + 1, state = ${encoded}
                WHERE id = ${id} AND version = ${expectedVersion}
                RETURNING id, version, state
              `,
          })(undefined).pipe(Effect.orDie);

          if (updated.length > 0) {
            return yield* decodeCheckRow(updated[0]);
          }

          const existing = yield* SqlSchema.findAll({
            Request: Schema.Void,
            Result: CheckVersionRowCodec,
            execute: () =>
              sql`
                SELECT version FROM ${table} WHERE id = ${id}
              `,
          })(undefined).pipe(Effect.orDie);

          if (existing.length === 0) {
            return yield* CheckStore.CheckNotFoundError.make({ checkId: id });
          }

          return yield* CheckStore.CheckVersionConflictError.make({
            checkId: id,
            expectedVersion,
            actualVersion: Number(existing[0].version),
          });
        }),
      )
      .pipe(Effect.catchTag("SqlError", (error) => Effect.die(error)));
  });

  const remove = Effect.fn("Sql.CheckStore.remove")(function* (id: string) {
    const removed = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: InsertedRowCodec,
      execute: () =>
        sql`
          DELETE FROM ${table} WHERE id = ${id} RETURNING id
        `,
    })(undefined).pipe(Effect.orDie);

    if (removed.length === 0) {
      return yield* CheckStore.CheckNotFoundError.make({ checkId: id });
    }
  });

  return { create, get, list, update, remove };
});

export const makeReceiptStore: Effect.Effect<
  ReceiptStore.ReceiptStoreService,
  SqlError,
  SqlClient.SqlClient
> = Effect.gen(function* () {
  const sql = (yield* SqlClient.SqlClient).withoutTransforms();
  const table = sql("recipt_receipts");

  yield* sql`
    CREATE TABLE IF NOT EXISTS ${table} (
      id TEXT PRIMARY KEY,
      snapshot TEXT NOT NULL
    )
  `;

  const save = Effect.fn("Sql.ReceiptStore.save")(function* (
    id: string,
    snapshot: Model.ReceiptSnapshot,
  ) {
    const encoded = yield* encodeReceiptSnapshot(snapshot);
    const decoded = yield* decodeReceiptSnapshot(encoded);

    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: InsertedRowCodec,
      execute: () =>
        sql`
          INSERT INTO ${table} (id, snapshot)
          VALUES (${id}, ${encoded})
          ON CONFLICT (id) DO NOTHING
          RETURNING id
        `,
    })(undefined).pipe(Effect.orDie);

    if (rows.length === 0) {
      return yield* ReceiptStore.ReceiptAlreadyExistsError.make({ receiptId: id });
    }

    return ReceiptStore.ReceiptRecord.make({ id, snapshot: decoded });
  });

  const get = Effect.fn("Sql.ReceiptStore.get")(function* (id: string) {
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: ReceiptRowCodec,
      execute: () =>
        sql`
          SELECT id, snapshot FROM ${table} WHERE id = ${id}
        `,
    })(undefined).pipe(Effect.orDie);

    if (rows.length === 0) {
      return yield* ReceiptStore.ReceiptNotFoundError.make({ receiptId: id });
    }

    return yield* decodeReceiptRow(rows[0]);
  });

  const list = Effect.gen(function* () {
    const rows = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: ReceiptRowCodec,
      execute: () =>
        sql`
          SELECT id, snapshot FROM ${table} ORDER BY id
        `,
    })(undefined).pipe(Effect.orDie);

    return yield* Effect.forEach(rows, decodeReceiptRow, { concurrency: 1 });
  }).pipe(Effect.withSpan("Sql.ReceiptStore.list"));

  const remove = Effect.fn("Sql.ReceiptStore.remove")(function* (id: string) {
    const removed = yield* SqlSchema.findAll({
      Request: Schema.Void,
      Result: InsertedRowCodec,
      execute: () =>
        sql`
          DELETE FROM ${table} WHERE id = ${id} RETURNING id
        `,
    })(undefined).pipe(Effect.orDie);

    if (removed.length === 0) {
      return yield* ReceiptStore.ReceiptNotFoundError.make({ receiptId: id });
    }
  });

  return { save, get, list, remove };
});

export const checkStoreLayer: Layer.Layer<CheckStore.CheckStore, SqlError, SqlClient.SqlClient> =
  Layer.unwrap(Effect.map(makeCheckStore, (store) => Layer.succeed(CheckStore.CheckStore, store)));

export const receiptStoreLayer: Layer.Layer<
  ReceiptStore.ReceiptStore,
  SqlError,
  SqlClient.SqlClient
> = Layer.unwrap(
  Effect.map(makeReceiptStore, (store) => Layer.succeed(ReceiptStore.ReceiptStore, store)),
);

export const layer: Layer.Layer<
  CheckStore.CheckStore | ReceiptStore.ReceiptStore,
  SqlError,
  SqlClient.SqlClient
> = Layer.mergeAll(checkStoreLayer, receiptStoreLayer);
