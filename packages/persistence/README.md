# @recipt/persistence

Optional persistence ports and adapters for open cart/POS checks, finalized receipts, and cached price lookups. `@recipt/core` remains pure and storage-agnostic; this package owns the store contracts and reference backends.

## Stores

- **`CheckStore`** (`@recipt/persistence/CheckStore`) — `Context.Service` for open `CheckRecord` values (`{ id, version, state: PricingState }`) cloned through `Schema`. Methods: `create(id, state)`, `get(id)`, `list`, `update(id, expectedVersion, state)`, `remove(id)`. Typed errors: `CheckAlreadyExistsError`, `CheckNotFoundError`, `CheckVersionConflictError`.
- **`ReceiptStore`** (`@recipt/persistence/ReceiptStore`) — `Context.Service` for finalized `ReceiptRecord` values (`{ id, snapshot: ReceiptSnapshot }`). Methods: `save(id, snapshot)`, `get(id)`, `list`, `remove(id)`. Typed errors: `ReceiptAlreadyExistsError`, `ReceiptNotFoundError`.
- **`CachedPriceBook`** (`@recipt/persistence/CachedPriceBook`) — wraps a `PriceBook` lookup in `effect/persistence/PersistedCache`. Exports `PriceLookup`, `CachedPriceBookOptions` (`storeId`, `timeToLive`, `inMemoryTTL`, `inMemoryCapacity`), `PriceBookService`, `makeCache`, `makePriceBook`, and `layer` (provides `@recipt/core/Service.PriceBook`). Requires an `effect/persistence/Persistence` layer (for example `Persistence.layerMemory`).

## Layers

| Subpath                             | Exports                                                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@recipt/persistence/Memory`        | `checkStoreLayer`, `receiptStoreLayer`, `layer` — in-memory `Ref`/`HashMap` stores using the same schemas and semantics as the SQL adapters        |
| `@recipt/persistence/Sql`           | `makeCheckStore`, `makeReceiptStore`, `checkStoreLayer`, `receiptStoreLayer`, `layer` — `SqlClient`-backed stores using tables `recipt_checks` and `recipt_receipts`, JSON-encoding values with `Schema` and optimistic version checks in a transaction |
| `@recipt/persistence/CachedPriceBook` | `makePriceBook`, `makeCache`, `layer` — cached price lookup with configurable TTLs and capacity                                                   |

The SQL layer requires a `SqlClient` service and surfaces `effect/sql/SqlError`; provide an adapter such as `@effect/sql-sqlite-node`'s `SqliteClient.layer` (used in the tests). The root `@recipt/persistence` barrel re-exports every module as a namespace.

## Example

```ts
import * as CheckStore from "@recipt/persistence/CheckStore";
import * as Memory from "@recipt/persistence/Memory";
import * as ReceiptStore from "@recipt/persistence/ReceiptStore";
import * as Effect from "effect/Effect";

const program = Effect.gen(function* () {
  const checks = yield* CheckStore.CheckStore;
  const receipts = yield* ReceiptStore.ReceiptStore;

  return {
    checks: yield* checks.list,
    receipts: yield* receipts.list,
  };
});

await Effect.runPromise(program.pipe(Effect.provide(Memory.layer)));
```

For SQL-backed storage, compose `Sql.layer` with a `SqlClient` layer; for cached price books, provide `CachedPriceBook.layer(lookup, options)` and an `effect/persistence/Persistence` layer.
