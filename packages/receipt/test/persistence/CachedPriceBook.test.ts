// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - tests exercise the pinned effect/persistence and SQLite adapters
import assert from "node:assert/strict";
import { SqliteClient } from "@effect/sql-sqlite-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Persistence from "effect/persistence/Persistence";
import * as Ref from "effect/Ref";
import { describe, expect, it } from "vitest";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as CachedPriceBook from "../../src/persistence/CachedPriceBook.ts";
import * as CoreService from "../../src/Service.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

describe("CachedPriceBook", () => {
  it("caches lookups in memory and reuses persisted results across caches", () => {
    const program = Effect.gen(function* () {
      const calls = yield* Ref.make(0);

      const load = (sku: string) =>
        Ref.update(calls, (count) => count + 1).pipe(
          Effect.andThen(
            sku === "SKU-1" ? Effect.succeedSome(makeMoney(500n)) : Effect.succeedNone,
          ),
        );

      const options = { storeId: "cached-price-book-test", timeToLive: "1 minute" } as const;
      const first = yield* CachedPriceBook.makePriceBook(load, options);
      const second = yield* CachedPriceBook.makePriceBook(load, options);

      const price = yield* first.lookup("SKU-1");
      assert(Option.isSome(price));
      expect(price.value.amount).toBe(500n);

      const cached = yield* first.lookup("SKU-1");
      assert(Option.isSome(cached));
      expect(cached.value.amount).toBe(500n);

      const afterFirst = yield* Ref.get(calls);
      expect(afterFirst).toBe(1);

      const persisted = yield* second.lookup("SKU-1");
      assert(Option.isSome(persisted));
      expect(persisted.value.amount).toBe(500n);

      const afterPersisted = yield* Ref.get(calls);
      expect(afterPersisted).toBe(1);

      const missing = yield* first.lookup("missing");
      expect(Option.isNone(missing)).toBe(true);

      const afterMissing = yield* Ref.get(calls);
      expect(afterMissing).toBe(2);

      const missingAgain = yield* second.lookup("missing");
      expect(Option.isNone(missingAgain)).toBe(true);

      const afterMissingAgain = yield* Ref.get(calls);
      expect(afterMissingAgain).toBe(2);
    });

    program.pipe(Effect.scoped, Effect.provide(Persistence.layerMemory), Effect.runSync);
  });

  it("provides a PriceBook layer", () => {
    const load = (sku: string) =>
      sku === "SKU-1" ? Effect.succeedSome(makeMoney(750n)) : Effect.succeedNone;

    const program = Effect.gen(function* () {
      const priceBook = yield* CoreService.PriceBook;
      const price = yield* priceBook.lookup("SKU-1");
      const missing = yield* priceBook.lookup("SKU-2");

      assert(Option.isSome(price));
      expect(price.value.amount).toBe(750n);
      expect(Option.isNone(missing)).toBe(true);
    });

    program.pipe(
      Effect.provide(
        CachedPriceBook.layer(load, { storeId: "cached-price-book-layer-test" }).pipe(
          Layer.provide(Persistence.layerMemory),
        ),
      ),
      Effect.runSync,
    );
  });

  it("persists lookup results through SQL-backed persistence", () => {
    const program = Effect.gen(function* () {
      const calls = yield* Ref.make(0);

      const load = (sku: string) =>
        Ref.update(calls, (count) => count + 1).pipe(
          Effect.andThen(
            sku === "SKU-1" ? Effect.succeedSome(makeMoney(900n)) : Effect.succeedNone,
          ),
        );

      const options = { storeId: "cached-price-book-sql-test", timeToLive: "1 minute" } as const;
      const first = yield* CachedPriceBook.makePriceBook(load, options);
      const second = yield* CachedPriceBook.makePriceBook(load, options);

      const price = yield* first.lookup("SKU-1");
      assert(Option.isSome(price));
      expect(price.value.amount).toBe(900n);

      const afterFirst = yield* Ref.get(calls);
      expect(afterFirst).toBe(1);

      const persisted = yield* second.lookup("SKU-1");
      assert(Option.isSome(persisted));
      expect(persisted.value.amount).toBe(900n);

      const afterPersisted = yield* Ref.get(calls);
      expect(afterPersisted).toBe(1);
    });

    program.pipe(
      Effect.scoped,
      Effect.provide(
        Persistence.layerSql.pipe(Layer.provide(SqliteClient.layer({ filename: ":memory:" }))),
      ),
      Effect.runSync,
    );
  });
});
