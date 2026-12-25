import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Model from "../Model.ts";

export class ReceiptRecord extends Schema.Class<ReceiptRecord, { readonly brand: unique symbol }>(
  "ReceiptRecord",
)({
  id: Schema.String,
  snapshot: Model.ReceiptSnapshot,
}) {}

export class ReceiptNotFoundError extends Schema.TaggedError<
  ReceiptNotFoundError,
  { readonly brand: unique symbol }
>()("ReceiptNotFoundError", {
  receiptId: Schema.String,
}) {}

export class ReceiptAlreadyExistsError extends Schema.TaggedError<
  ReceiptAlreadyExistsError,
  { readonly brand: unique symbol }
>()("ReceiptAlreadyExistsError", {
  receiptId: Schema.String,
}) {}

export interface ReceiptStoreService {
  readonly save: (
    id: string,
    snapshot: Model.ReceiptSnapshot,
  ) => Effect.Effect<ReceiptRecord, ReceiptAlreadyExistsError>;
  readonly get: (id: string) => Effect.Effect<ReceiptRecord, ReceiptNotFoundError>;
  readonly list: Effect.Effect<ReadonlyArray<ReceiptRecord>>;
  readonly remove: (id: string) => Effect.Effect<void, ReceiptNotFoundError>;
}

const cloneSnapshot = (snapshot: Model.ReceiptSnapshot): Effect.Effect<Model.ReceiptSnapshot> =>
  Schema.encodeEffect(Model.ReceiptSnapshot)(snapshot).pipe(
    Effect.flatMap(Schema.decodeEffect(Model.ReceiptSnapshot)),
    Effect.orDie,
  );

const cloneRecord = (record: ReceiptRecord): Effect.Effect<ReceiptRecord> =>
  Effect.map(cloneSnapshot(record.snapshot), (snapshot) =>
    ReceiptRecord.make({
      id: record.id,
      snapshot,
    }),
  );

export class ReceiptStore extends Context.Service<ReceiptStore, ReceiptStoreService>()(
  "@potion.run/receipt/persistence/ReceiptStore",
) {
  static readonly make = Effect.gen(function* () {
    const receipts = yield* Ref.make(HashMap.empty<string, ReceiptRecord>());

    const save = Effect.fn("ReceiptStore.save")(function* (
      id: string,
      snapshot: Model.ReceiptSnapshot,
    ) {
      const stored = yield* cloneSnapshot(snapshot);
      const record = ReceiptRecord.make({ id, snapshot: stored });
      const returned = yield* cloneRecord(record);

      const created = yield* Ref.modify(
        receipts,
        (current): readonly [boolean, HashMap.HashMap<string, ReceiptRecord>] => {
          if (HashMap.has(current, id)) {
            return [false, current];
          }

          return [true, HashMap.set(current, id, record)];
        },
      );

      if (!created) {
        return yield* ReceiptAlreadyExistsError.make({ receiptId: id });
      }

      return returned;
    });

    const get = Effect.fn("ReceiptStore.get")(function* (id: string) {
      const current = yield* Ref.get(receipts);
      const record = HashMap.get(current, id);

      if (Option.isNone(record)) {
        return yield* ReceiptNotFoundError.make({ receiptId: id });
      }

      return yield* cloneRecord(record.value);
    });

    const list = Effect.gen(function* () {
      const current = yield* Ref.get(receipts);

      return yield* Effect.forEach(HashMap.toValues(current), cloneRecord, {
        concurrency: 1,
      });
    }).pipe(Effect.withSpan("ReceiptStore.list"));

    const remove = Effect.fn("ReceiptStore.remove")(function* (id: string) {
      const removed = yield* Ref.modify(
        receipts,
        (current): readonly [boolean, HashMap.HashMap<string, ReceiptRecord>] => {
          if (!HashMap.has(current, id)) {
            return [false, current];
          }

          return [true, HashMap.remove(current, id)];
        },
      );

      if (!removed) {
        return yield* ReceiptNotFoundError.make({ receiptId: id });
      }
    });

    return { save, get, list, remove };
  });

  static readonly layer = Layer.effect(this, this.make);
}
