import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Model from "../Model.ts";

export class CheckRecord extends Schema.Class<CheckRecord, { readonly brand: unique symbol }>(
  "CheckRecord",
)({
  id: Schema.String,
  version: Schema.Int,
  state: Model.PricingState,
}) {}

export class CheckNotFoundError extends Schema.TaggedError<
  CheckNotFoundError,
  { readonly brand: unique symbol }
>()("CheckNotFoundError", {
  checkId: Schema.String,
}) {}

export class CheckAlreadyExistsError extends Schema.TaggedError<
  CheckAlreadyExistsError,
  { readonly brand: unique symbol }
>()("CheckAlreadyExistsError", {
  checkId: Schema.String,
}) {}

export class CheckVersionConflictError extends Schema.TaggedError<
  CheckVersionConflictError,
  { readonly brand: unique symbol }
>()("CheckVersionConflictError", {
  checkId: Schema.String,
  expectedVersion: Schema.Int,
  actualVersion: Schema.Int,
}) {}

export type CheckStoreError =
  | CheckNotFoundError
  | CheckAlreadyExistsError
  | CheckVersionConflictError;

export interface CheckStoreService {
  readonly create: (
    id: string,
    state: Model.PricingState,
  ) => Effect.Effect<CheckRecord, CheckAlreadyExistsError>;
  readonly get: (id: string) => Effect.Effect<CheckRecord, CheckNotFoundError>;
  readonly list: Effect.Effect<ReadonlyArray<CheckRecord>>;
  readonly update: (
    id: string,
    expectedVersion: number,
    state: Model.PricingState,
  ) => Effect.Effect<CheckRecord, CheckNotFoundError | CheckVersionConflictError>;
  readonly remove: (id: string) => Effect.Effect<void, CheckNotFoundError>;
}

const cloneState = (state: Model.PricingState): Effect.Effect<Model.PricingState> =>
  Schema.encodeEffect(Model.PricingState)(state).pipe(
    Effect.flatMap(Schema.decodeEffect(Model.PricingState)),
    Effect.orDie,
  );

const cloneRecord = (record: CheckRecord): Effect.Effect<CheckRecord> =>
  Effect.map(cloneState(record.state), (state) =>
    CheckRecord.make({
      id: record.id,
      version: record.version,
      state,
    }),
  );

export class CheckStore extends Context.Service<CheckStore, CheckStoreService>()(
  "@potion.run/receipt/persistence/CheckStore",
) {
  static readonly make = Effect.gen(function* () {
    const records = yield* Ref.make(HashMap.empty<string, CheckRecord>());

    const create = Effect.fn("CheckStore.create")(function* (
      id: string,
      state: Model.PricingState,
    ) {
      const nextState = yield* cloneState(state);
      const record = CheckRecord.make({ id, version: 1, state: nextState });
      const returned = yield* cloneRecord(record);

      const created = yield* Ref.modify(
        records,
        (current): readonly [boolean, HashMap.HashMap<string, CheckRecord>] => {
          if (HashMap.has(current, id)) {
            return [false, current];
          }

          return [true, HashMap.set(current, id, record)];
        },
      );

      if (!created) {
        return yield* CheckAlreadyExistsError.make({ checkId: id });
      }

      return returned;
    });

    const get = Effect.fn("CheckStore.get")(function* (id: string) {
      const current = yield* Ref.get(records);
      const record = HashMap.get(current, id);

      if (Option.isNone(record)) {
        return yield* CheckNotFoundError.make({ checkId: id });
      }

      return yield* cloneRecord(record.value);
    });

    const list = Effect.gen(function* () {
      const current = yield* Ref.get(records);

      return yield* Effect.forEach(HashMap.toValues(current), cloneRecord, {
        concurrency: 1,
      });
    }).pipe(Effect.withSpan("CheckStore.list"));

    const update = Effect.fn("CheckStore.update")(function* (
      id: string,
      expectedVersion: number,
      state: Model.PricingState,
    ) {
      const nextState = yield* cloneState(state);

      const updated = CheckRecord.make({
        id,
        version: expectedVersion + 1,
        state: nextState,
      });

      const returned = yield* cloneRecord(updated);

      const outcome = yield* Ref.modify(
        records,
        (
          current,
        ): readonly [
          Result.Result<void, CheckNotFoundError | CheckVersionConflictError>,
          HashMap.HashMap<string, CheckRecord>,
        ] => {
          const existing = HashMap.get(current, id);

          if (Option.isNone(existing)) {
            return [Result.fail(CheckNotFoundError.make({ checkId: id })), current];
          }

          const record = existing.value;

          if (record.version !== expectedVersion) {
            return [
              Result.fail(
                CheckVersionConflictError.make({
                  checkId: id,
                  expectedVersion,
                  actualVersion: record.version,
                }),
              ),
              current,
            ];
          }

          return [Result.succeed(undefined), HashMap.set(current, id, updated)];
        },
      );

      if (Result.isFailure(outcome)) {
        return yield* outcome.failure;
      }

      return returned;
    });

    const remove = Effect.fn("CheckStore.remove")(function* (id: string) {
      const removed = yield* Ref.modify(
        records,
        (current): readonly [boolean, HashMap.HashMap<string, CheckRecord>] => {
          if (!HashMap.has(current, id)) {
            return [false, current];
          }

          return [true, HashMap.remove(current, id)];
        },
      );

      if (!removed) {
        return yield* CheckNotFoundError.make({ checkId: id });
      }
    });

    return { create, get, list, update, remove };
  });

  static readonly layer = Layer.effect(this, this.make);
}
