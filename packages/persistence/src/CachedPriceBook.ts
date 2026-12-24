// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/persistence is pinned by the workspace catalog for persisted price caches
import * as CoreService from "@recipt/core/Service";
import * as Money from "@recipt/money/Money";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Option from "effect/Option";
import * as Persistable from "effect/persistence/Persistable";
import * as PersistedCache from "effect/persistence/PersistedCache";
import type * as Persistence from "effect/persistence/Persistence";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

export class PriceLookup extends Persistable.Class<{
  payload: { sku: string };
}>()("PriceLookup", {
  primaryKey: (request) => `PriceLookup:${request.sku}`,
  success: Schema.Option(Money.Schema),
  error: Schema.Never,
}) {}

export interface CachedPriceBookOptions {
  readonly storeId?: string;
  readonly timeToLive?: Duration.Input;
  readonly inMemoryTTL?: Duration.Input;
  readonly inMemoryCapacity?: number;
}

export interface PriceBookService {
  readonly lookup: (sku: string) => Effect.Effect<Option.Option<Money.Money>>;
}

export const makeCache = <R = never>(
  lookup: (sku: string) => Effect.Effect<Option.Option<Money.Money>, never, R>,
  options?: CachedPriceBookOptions,
): Effect.Effect<
  PersistedCache.PersistedCache<PriceLookup>,
  never,
  Persistence.Persistence | R | Scope.Scope
> =>
  Effect.gen(function* () {
    const storeId = options?.storeId ?? "recipt-price-book";
    const timeToLive = options?.timeToLive ?? Duration.minutes(5);
    const inMemoryTTL = options?.inMemoryTTL ?? Duration.seconds(30);
    const inMemoryCapacity = options?.inMemoryCapacity ?? 1024;

    return yield* PersistedCache.make((request: PriceLookup) => lookup(request.sku), {
      storeId,
      timeToLive: () => timeToLive,
      inMemoryTTL: () => inMemoryTTL,
      inMemoryCapacity,
      requireServicesAt: "construction",
    });
  });

export const makePriceBook = <R = never>(
  lookup: (sku: string) => Effect.Effect<Option.Option<Money.Money>, never, R>,
  options?: CachedPriceBookOptions,
): Effect.Effect<PriceBookService, never, Persistence.Persistence | R | Scope.Scope> =>
  Effect.gen(function* () {
    const cache = yield* makeCache(lookup, options);

    const cachedLookup = (sku: string): Effect.Effect<Option.Option<Money.Money>> =>
      cache.get(new PriceLookup({ sku })).pipe(Effect.orDie);

    return { lookup: cachedLookup };
  });

export const layer = <R = never>(
  lookup: (sku: string) => Effect.Effect<Option.Option<Money.Money>, never, R>,
  options?: CachedPriceBookOptions,
): Layer.Layer<CoreService.PriceBook, never, Persistence.Persistence | R> =>
  Layer.unwrap(
    Effect.map(makePriceBook(lookup, options), (priceBook) =>
      Layer.succeed(CoreService.PriceBook, priceBook),
    ),
  );
