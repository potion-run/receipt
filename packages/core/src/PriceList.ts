import type { CurrencyMismatchError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Model from "./Model.ts";
import type { PricingRule } from "./Rule.ts";

export class PriceWindow extends Schema.Class<PriceWindow, { readonly brand: unique symbol }>(
  "PriceWindow",
)({
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
}) {}

export const PriceStrategy = Schema.Literals(["lowest", "priority"]);

export type PriceStrategy = typeof PriceStrategy.Type;

export class PriceEntry extends Schema.Class<PriceEntry, { readonly brand: unique symbol }>(
  "PriceEntry",
)({
  id: Schema.optionalKey(Schema.String),
  sku: Schema.String,
  unitPrice: Money.Schema,
  priority: Schema.optionalKey(Schema.Int),
  channel: Schema.optionalKey(Schema.String),
  customerGroup: Schema.optionalKey(Schema.String),
  window: Schema.optionalKey(PriceWindow),
}) {}

export class PriceContext extends Schema.Class<PriceContext, { readonly brand: unique symbol }>(
  "PriceContext",
)({
  channel: Schema.optionalKey(Schema.String),
  customerGroup: Schema.optionalKey(Schema.String),
  window: Schema.optionalKey(PriceWindow),
}) {}

export class PriceList extends Schema.Class<PriceList, { readonly brand: unique symbol }>(
  "PriceList",
)({
  id: Schema.optionalKey(Schema.String),
  entries: Schema.Array(PriceEntry),
}) {}

const windowOverlaps = (left: PriceWindow, right: PriceWindow): boolean => {
  const leftStart = DateTime.toEpochMillis(left.start);
  const leftEnd = DateTime.toEpochMillis(left.end);
  const rightStart = DateTime.toEpochMillis(right.start);
  const rightEnd = DateTime.toEpochMillis(right.end);

  return leftStart <= rightEnd && rightStart <= leftEnd;
};

const matchesDimension = (required?: string, actual?: string): boolean =>
  required === undefined || required === actual;

const matchesContext = (entry: PriceEntry, context: PriceContext): boolean => {
  if (!matchesDimension(entry.channel, context.channel)) {
    return false;
  }

  if (!matchesDimension(entry.customerGroup, context.customerGroup)) {
    return false;
  }

  if (entry.window === undefined) {
    return true;
  }

  if (context.window === undefined) {
    return false;
  }

  return windowOverlaps(entry.window, context.window);
};

export const eligibleEntries = (
  priceList: PriceList,
  sku: string,
  context: PriceContext,
): ReadonlyArray<PriceEntry> =>
  Array.filter(priceList.entries, (entry) => entry.sku === sku && matchesContext(entry, context));

const pickLowestPrice = (
  current: PriceEntry,
  candidate: PriceEntry,
): Effect.Effect<PriceEntry, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const candidateIsLower = yield* Money.lessThan(candidate.unitPrice, current.unitPrice);

    return candidateIsLower ? candidate : current;
  });

const pickByPriority = (
  current: PriceEntry,
  candidate: PriceEntry,
): Effect.Effect<PriceEntry, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const currentPriority = current.priority ?? 0;
    const candidatePriority = candidate.priority ?? 0;

    if (candidatePriority > currentPriority) {
      return candidate;
    }

    if (candidatePriority < currentPriority) {
      return current;
    }

    const candidateIsLower = yield* Money.lessThan(candidate.unitPrice, current.unitPrice);

    return candidateIsLower ? candidate : current;
  });

const selectEntry = (
  entries: ReadonlyArray<PriceEntry>,
  strategy: PriceStrategy,
): Effect.Effect<Option.Option<PriceEntry>, CurrencyMismatchError> => {
  const [first, ...rest] = entries;

  if (first === undefined) {
    return Effect.succeedNone;
  }

  const chooser = strategy === "priority" ? pickByPriority : pickLowestPrice;

  return Effect.reduce(rest, () => first, chooser).pipe(Effect.asSome);
};

export const resolveEntry = (
  priceList: PriceList,
  sku: string,
  context: PriceContext,
  strategy: PriceStrategy = "lowest",
): Effect.Effect<Option.Option<PriceEntry>, CurrencyMismatchError> =>
  selectEntry(eligibleEntries(priceList, sku, context), strategy);

const makePriceWindow = (instant: DateTime.Utc): PriceWindow =>
  PriceWindow.make({ start: instant, end: instant });

const withWindow = (context: PriceContext, window: PriceWindow): PriceContext => {
  if (context.channel === undefined) {
    if (context.customerGroup === undefined) {
      return PriceContext.make({ window });
    }

    return PriceContext.make({ customerGroup: context.customerGroup, window });
  }

  if (context.customerGroup === undefined) {
    return PriceContext.make({ channel: context.channel, window });
  }

  return PriceContext.make({
    channel: context.channel,
    customerGroup: context.customerGroup,
    window,
  });
};

const ensureWindow = (context: PriceContext): Effect.Effect<PriceContext> =>
  context.window === undefined
    ? Effect.map(DateTime.now, (now) => withWindow(context, makePriceWindow(now)))
    : Effect.succeed(context);

export const resolveAtClock = (
  priceList: PriceList,
  sku: string,
  context: PriceContext = PriceContext.make({}),
  strategy: PriceStrategy = "lowest",
): Effect.Effect<Option.Option<PriceEntry>, CurrencyMismatchError> =>
  Effect.flatMap(ensureWindow(context), (resolvedContext) =>
    resolveEntry(priceList, sku, resolvedContext, strategy),
  );

export const resolvePrice = (
  priceList: PriceList,
  sku: string,
  context: PriceContext,
  strategy: PriceStrategy = "lowest",
): Effect.Effect<Option.Option<Money.Money<string>>, CurrencyMismatchError> =>
  resolveEntry(priceList, sku, context, strategy).pipe(
    Effect.flatMap((entry) =>
      Option.match(entry, {
        onNone: () => Effect.succeedNone,
        onSome: (value) => Effect.succeedSome(value.unitPrice),
      }),
    ),
  );

const updateState = (
  state: Model.PricingState,
  lines: ReadonlyArray<Model.LineItem>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines,
    adjustments: state.adjustments,
    taxLines: state.taxLines,
    fees: state.fees,
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const resolveLinePrice = (
  priceList: PriceList,
  line: Model.LineItem,
  context: PriceContext,
  strategy: PriceStrategy,
): Effect.Effect<Model.LineItem, CurrencyMismatchError> => {
  if (line.sku === undefined) {
    return Effect.succeed(line);
  }

  return Effect.map(resolveEntry(priceList, line.sku, context, strategy), (entry) =>
    Option.match(entry, {
      onNone: () => line,
      onSome: (value) =>
        Model.LineItem.make(Object.assign({}, line, { unitPrice: value.unitPrice })),
    }),
  );
};

export const rule =
  (
    priceList: PriceList,
    context: PriceContext = PriceContext.make({}),
    strategy: PriceStrategy = "lowest",
  ): PricingRule<never, CurrencyMismatchError, never> =>
  (state) =>
    Effect.gen(function* () {
      const resolvedContext = yield* ensureWindow(context);

      const lines = yield* Effect.forEach(
        state.lines,
        (line) => resolveLinePrice(priceList, line, resolvedContext, strategy),
        { concurrency: 1 },
      );

      return updateState(state, lines);
    });
