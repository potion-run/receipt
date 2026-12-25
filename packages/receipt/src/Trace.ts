import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import type { PricingError } from "./Error.ts";
import type * as Fx from "./Fx.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - FxSnapshot carries exact effect/Rational rates pinned by the workspace catalog
import * as Money from "./money/Money.ts";
import * as Quantity from "./units/Quantity.ts";

export const Applied = Schema.TaggedStruct("Applied", {
  ruleId: Schema.String,
  ruleLabel: Schema.optionalKey(Schema.String),
});

export type Applied = typeof Applied.Type;

export const Skipped = Schema.TaggedStruct("Skipped", {
  ruleId: Schema.String,
  ruleLabel: Schema.optionalKey(Schema.String),
  reason: Schema.String,
  missingAmount: Schema.optionalKey(Money.Schema),
  missingQuantity: Schema.optionalKey(Quantity.Schema),
  hint: Schema.optionalKey(Schema.String),
});

export type Skipped = typeof Skipped.Type;

export const LostCompetition = Schema.TaggedStruct("LostCompetition", {
  ruleId: Schema.String,
  ruleLabel: Schema.optionalKey(Schema.String),
  winnerId: Schema.String,
  winnerLabel: Schema.optionalKey(Schema.String),
  grandTotal: Money.Schema,
  winnerGrandTotal: Money.Schema,
});

export type LostCompetition = typeof LostCompetition.Type;

export const TraceEntry = Schema.Union([Applied, Skipped, LostCompetition]);

export type TraceEntry = typeof TraceEntry.Type;

export const Eligible = Schema.TaggedStruct("Eligible", {});

export type Eligible = typeof Eligible.Type;

export const Ineligible = Schema.TaggedStruct("Ineligible", {
  reason: Schema.String,
  missingAmount: Schema.optionalKey(Money.Schema),
  missingQuantity: Schema.optionalKey(Quantity.Schema),
});

export type Ineligible = typeof Ineligible.Type;

export const EligibilityResult = Schema.Union([Eligible, Ineligible]);

export type EligibilityResult = typeof EligibilityResult.Type;

export interface TraceSink {
  readonly record: (entry: TraceEntry) => Effect.Effect<void>;
}

export const TraceSink = Context.Reference<Option.Option<TraceSink>>(
  "@potion.run/receipt/Trace/Sink",
  {
    defaultValue: () => Option.none(),
  },
);

export const recordTrace = (entry: TraceEntry): Effect.Effect<void> =>
  Effect.gen(function* () {
    const sink = yield* TraceSink;

    if (Option.isNone(sink)) {
      return;
    }

    yield* sink.value.record(entry);
  });

const currencyPrefix = (code: string): string => {
  if (code === "USD") {
    return "$";
  }

  if (code === "EUR") {
    return "€";
  }

  if (code === "GBP") {
    return "£";
  }

  if (code === "JPY") {
    return "¥";
  }

  return `${code} `;
};

const formatMoney = (money: Money.Money<string>): string => {
  const prefix = currencyPrefix(money.currency.code);

  if (money.currency.base !== 10n) {
    return `${prefix}${money.amount.toString()}`;
  }

  const negative = money.amount < 0n;
  const absolute = negative ? -money.amount : money.amount;
  const divisor = 10n ** BigInt(money.scale);
  const whole = absolute / divisor;
  const fraction = absolute % divisor;
  const sign = negative ? "-" : "";

  if (money.scale === 0) {
    return `${sign}${prefix}${whole}`;
  }

  const padded = Str.padStart(fraction.toString(), money.scale, "0");

  return `${sign}${prefix}${whole}.${padded}`;
};

const formatQuantity = (quantity: Quantity.Quantity<string>): string => {
  const base = Quantity.toBase(quantity);

  return base.denominator === 1n
    ? base.numerator.toString()
    : `${base.numerator.toString()}/${base.denominator.toString()}`;
};

export const upsellHint = (
  label: string,
  missingAmount?: Money.Money<string>,
  missingQuantity?: Quantity.Quantity<string>,
): Option.Option<string> => {
  if (missingAmount !== undefined && missingQuantity !== undefined) {
    return Option.some(
      `Add ${formatMoney(missingAmount)} and ${formatQuantity(missingQuantity)} more for ${label}`,
    );
  }

  if (missingAmount !== undefined) {
    return Option.some(`Add ${formatMoney(missingAmount)} more for ${label}`);
  }

  if (missingQuantity !== undefined) {
    return Option.some(`Add ${formatQuantity(missingQuantity)} more for ${label}`);
  }

  return Option.none();
};

export const upsellHints = (trace: ReadonlyArray<TraceEntry>): ReadonlyArray<string> =>
  Array.flatMap(trace, (entry) => {
    if (!Schema.is(Skipped)(entry)) {
      return [];
    }

    const hint =
      entry.hint === undefined
        ? upsellHint(entry.ruleLabel ?? entry.ruleId, entry.missingAmount, entry.missingQuantity)
        : Option.some(entry.hint);

    return Option.match(hint, {
      onNone: () => [],
      onSome: (value) => [value],
    });
  });

export class TracedReceipt extends Schema.Class<TracedReceipt, { readonly brand: unique symbol }>(
  "TracedReceipt",
)({
  receipt: Model.ReceiptSnapshot,
  trace: Schema.Array(TraceEntry),
  hints: Schema.Array(Schema.String),
}) {
  get snapshot(): Model.ReceiptSnapshot {
    return this.receipt;
  }

  get entries(): ReadonlyArray<TraceEntry> {
    return this.trace;
  }
}

type TraceableRule<E, R> = (state: Model.PricingState) => Effect.Effect<Model.PricingState, E, R>;

const isTraceableRule = <E, R>(
  value: TraceableRule<E, R> | Model.PricingState,
): value is TraceableRule<E, R> => Predicate.isFunction(value);

const makeTracedReceipt = (
  evaluated: Model.PricingState,
  totals: Model.Totals,
  fx?: Fx.FxSnapshot,
): Model.ReceiptSnapshot => {
  const fields = {
    currency: evaluated.currency,
    lines: evaluated.lines,
    adjustments: evaluated.adjustments,
    taxLines: evaluated.taxLines,
    fees: evaluated.fees,
    tips: evaluated.tips,
    rounding: evaluated.rounding,
    totals,
    taxExemption: evaluated.taxExemption,
    taxAudit: evaluated.taxAudit,
  };

  return fx === undefined
    ? Model.ReceiptSnapshot.make(fields)
    : Model.ReceiptSnapshot.make({ ...fields, fx });
};

const evaluateTraced = <E, R>(
  rule: TraceableRule<E, R>,
  state: Model.PricingState,
  fx?: Fx.FxSnapshot,
): Effect.Effect<TracedReceipt, E | PricingError, R> =>
  Effect.gen(function* () {
    const entries = yield* Ref.make<ReadonlyArray<TraceEntry>>([]);

    const sink: TraceSink = {
      record: (entry) => Ref.update(entries, (current) => Array.append(current, entry)),
    };

    const evaluated = yield* Effect.provideService(rule(state), TraceSink, Option.some(sink));
    const trace = yield* Ref.get(entries);
    const totals = yield* Ledger.totals(evaluated);
    const receipt = makeTracedReceipt(evaluated, totals, fx);

    return TracedReceipt.make({ receipt, trace, hints: upsellHints(trace) });
  });

export function evaluateWithTrace<E = never, R = never>(
  rule: TraceableRule<E, R>,
  state: Model.PricingState,
  fx?: Fx.FxSnapshot,
): Effect.Effect<TracedReceipt, E | PricingError, R>;
export function evaluateWithTrace<E = never, R = never>(
  state: Model.PricingState,
  rule: TraceableRule<E, R>,
  fx?: Fx.FxSnapshot,
): Effect.Effect<TracedReceipt, E | PricingError, R>;
export function evaluateWithTrace<E = never, R = never>(
  rule: TraceableRule<E, R>,
): (
  state: Model.PricingState,
  fx?: Fx.FxSnapshot,
) => Effect.Effect<TracedReceipt, E | PricingError, R>;
export function evaluateWithTrace<E = never, R = never>(
  state: Model.PricingState,
): (
  rule: TraceableRule<E, R>,
  fx?: Fx.FxSnapshot,
) => Effect.Effect<TracedReceipt, E | PricingError, R>;
export function evaluateWithTrace<E = never, R = never>(
  first: TraceableRule<E, R> | Model.PricingState,
  second?: TraceableRule<E, R> | Model.PricingState,
  third?: Fx.FxSnapshot,
):
  | Effect.Effect<TracedReceipt, E | PricingError, R>
  | ((
      state: Model.PricingState,
      fx?: Fx.FxSnapshot,
    ) => Effect.Effect<TracedReceipt, E | PricingError, R>)
  | ((
      rule: TraceableRule<E, R>,
      fx?: Fx.FxSnapshot,
    ) => Effect.Effect<TracedReceipt, E | PricingError, R>) {
  if (second === undefined) {
    if (isTraceableRule(first)) {
      return (state: Model.PricingState, fx?: Fx.FxSnapshot) => evaluateTraced(first, state, fx);
    }

    return (rule: TraceableRule<E, R>, fx?: Fx.FxSnapshot) => evaluateTraced(rule, first, fx);
  }

  if (isTraceableRule(first)) {
    return isTraceableRule(second)
      ? Effect.die("Invalid evaluateWithTrace arguments")
      : evaluateTraced(first, second, third);
  }

  return isTraceableRule(second)
    ? evaluateTraced(second, first, third)
    : Effect.die("Invalid evaluateWithTrace arguments");
}
