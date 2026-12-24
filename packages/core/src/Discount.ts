// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact pricing arithmetic
import * as AllocateApi from "@recipt/money/Allocate";
import type { Ratio, RemainderStrategy } from "@recipt/money/Allocate";
import type {
  CurrencyMismatchError,
  InvalidRatiosError,
  InvalidScaleError,
} from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Quantity from "@recipt/units/Quantity";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import { InvalidPricingStateError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";
import { toRate, toRational, type PercentInput, type VolumeTier } from "./Spec.ts";

type DiscountError =
  | CurrencyMismatchError
  | InvalidScaleError
  | InvalidRatiosError
  | InvalidPricingStateError;

type DiscountRule<E = never, R = never> = (
  state: Model.PricingState,
) => Effect.Effect<Model.PricingState, E, R>;

const updateState = (
  state: Model.PricingState,
  adjustments: ReadonlyArray<Model.Adjustment>,
): Model.PricingState =>
  Model.PricingState.make({
    currency: state.currency,
    lines: state.lines,
    adjustments,
    taxLines: state.taxLines,
    fees: state.fees,
    tips: state.tips,
    rounding: state.rounding,
    taxExemption: state.taxExemption,
    taxAudit: state.taxAudit,
  });

const appendAdjustment = (
  state: Model.PricingState,
  adjustment: Model.Adjustment,
): Model.PricingState => updateState(state, [...state.adjustments, adjustment]);

const appendAdjustments = (
  state: Model.PricingState,
  additions: ReadonlyArray<Model.Adjustment>,
): Model.PricingState =>
  additions.length === 0 ? state : updateState(state, [...state.adjustments, ...additions]);

const findLine = (state: Model.PricingState, lineId: string): Option.Option<Model.LineItem> =>
  Array.findFirst(state.lines, (line) => line.id === lineId);

const missingLine = (lineId: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({
    field: "lineId",
    reason: `Unknown line: ${lineId}`,
  });

const isDiscountableLine = (line: Model.LineItem): boolean => line.isDiscountable !== false;

const discountableLines = (lines: ReadonlyArray<Model.LineItem>): ReadonlyArray<Model.LineItem> =>
  Array.filter(lines, isDiscountableLine);

const discountableGross = (
  state: Model.PricingState,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const lines = discountableLines(state.lines);
    const grosses = yield* Effect.forEach(lines, Ledger.lineGross, { concurrency: 1 });
    const zero = yield* Money.zero(state.currency);

    return yield* Effect.reduce(
      grosses,
      () => zero,
      (total, amount) => Money.add(total, amount),
    );
  });

const makeAdjustment = (
  id: string,
  label: string,
  amount: Money.Money<string>,
  lineId?: string,
): Model.Adjustment =>
  lineId === undefined
    ? Model.Adjustment.make({ id, label, amount })
    : Model.Adjustment.make({ id, label, amount, lineId });

const percentAdjustment = (
  state: Model.PricingState,
  base: Money.Money<string>,
  rate: Rational.Rational,
  id: string,
  label: string,
  lineId?: string,
): Effect.Effect<Model.PricingState, never> =>
  Effect.gen(function* () {
    const amount = yield* Money.multiply(base, rate);

    if (!Money.isPositive(amount)) {
      return state;
    }

    return appendAdjustment(state, makeAdjustment(id, label, amount, lineId));
  });

export const orderPercent =
  (
    percent: PercentInput,
    label = "Discount",
    id = "discount-order-percent",
  ): DiscountRule<CurrencyMismatchError | InvalidScaleError> =>
  (state) =>
    Effect.gen(function* () {
      const gross = yield* discountableGross(state);

      return yield* percentAdjustment(state, gross, toRate(percent), id, label);
    });

export const linePercent =
  (
    percent: PercentInput,
    lineId: string,
    label = "Discount",
    id = "discount-line-percent",
  ): DiscountRule<DiscountError> =>
  (state) =>
    Effect.gen(function* () {
      const line = findLine(state, lineId);

      if (Option.isNone(line)) {
        return yield* missingLine(lineId);
      }

      if (!isDiscountableLine(line.value)) {
        return state;
      }

      const gross = yield* Ledger.lineGross(line.value);

      return yield* percentAdjustment(
        state,
        gross,
        toRate(percent),
        `${id}:${lineId}`,
        label,
        lineId,
      );
    });

export const percent = orderPercent;

const normalizeAmount = (
  state: Model.PricingState,
  amount: Money.Money<string>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(state.currency);

    return yield* Money.add(zero, amount);
  });

const fixedAdjustment = (
  state: Model.PricingState,
  amount: Money.Money<string>,
  id: string,
  label: string,
  lineId?: string,
): Effect.Effect<
  Model.PricingState,
  CurrencyMismatchError | InvalidScaleError | InvalidPricingStateError
> =>
  Effect.gen(function* () {
    if (lineId !== undefined) {
      const line = findLine(state, lineId);

      if (Option.isNone(line)) {
        return yield* missingLine(lineId);
      }

      if (!isDiscountableLine(line.value)) {
        return state;
      }
    }

    const normalized = yield* normalizeAmount(state, amount);

    if (!Money.isPositive(normalized)) {
      return state;
    }

    const adjustmentId = lineId === undefined ? id : `${id}:${lineId}`;

    return appendAdjustment(state, makeAdjustment(adjustmentId, label, normalized, lineId));
  });

export const fixed =
  (
    amount: Money.Money<string>,
    label = "Discount",
    id = "discount-fixed",
  ): DiscountRule<CurrencyMismatchError | InvalidScaleError | InvalidPricingStateError> =>
  (state) =>
    fixedAdjustment(state, amount, id, label, undefined);

export const orderFixed = fixed;

export const lineFixed =
  (
    amount: Money.Money<string>,
    lineId: string,
    label = "Discount",
    id = "discount-line-fixed",
  ): DiscountRule<CurrencyMismatchError | InvalidScaleError | InvalidPricingStateError> =>
  (state) =>
    fixedAdjustment(state, amount, id, label, lineId);

export const fixedPrice =
  (
    price: Money.Money<string>,
    lineId: string,
    label = "Fixed price",
    id = "discount-fixed-price",
  ): DiscountRule<CurrencyMismatchError | InvalidScaleError | InvalidPricingStateError> =>
  (state) =>
    Effect.gen(function* () {
      const line = findLine(state, lineId);

      if (Option.isNone(line)) {
        return yield* missingLine(lineId);
      }

      if (!isDiscountableLine(line.value)) {
        return state;
      }

      const current = yield* Ledger.lineGross(line.value);
      const target = yield* Money.multiply(price, line.value.quantity.value);
      const discount = yield* Money.subtract(current, target);

      if (!Money.isPositive(discount)) {
        return state;
      }

      return appendAdjustment(state, makeAdjustment(`${id}:${lineId}`, label, discount, lineId));
    });

const allocateFreeUnits = (
  lines: ReadonlyArray<Model.LineItem>,
  index: number,
  remaining: Rational.Rational,
  id: string,
  label: string,
): Effect.Effect<ReadonlyArray<Model.Adjustment>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const line = lines[index];

    if (line === undefined || !Rational.isPositive(remaining)) {
      return [];
    }

    const freeQuantity = Rational.isLessThanOrEqualTo(remaining, line.quantity.value)
      ? remaining
      : line.quantity.value;

    const nextRemaining = Rational.subtract(remaining, freeQuantity);
    const rest = yield* allocateFreeUnits(lines, index + 1, nextRemaining, id, label);

    if (!Rational.isPositive(freeQuantity)) {
      return rest;
    }

    const amount = yield* Money.multiply(line.unitPrice, freeQuantity);

    if (!Money.isPositive(amount)) {
      return rest;
    }

    const adjustment = makeAdjustment(`${id}:${line.id}`, label, amount, line.id);

    return Array.prepend(rest, adjustment);
  });

export const buyXGetY =
  (
    buyQuantity: number,
    getQuantity: number,
    label = "Buy X Get Y",
    id = "discount-buy-x-get-y",
    sku?: string,
  ): DiscountRule<CurrencyMismatchError> =>
  (state) =>
    Effect.gen(function* () {
      if (buyQuantity <= 0 || getQuantity <= 0) {
        return state;
      }

      const matching =
        sku === undefined ? state.lines : Array.filter(state.lines, (line) => line.sku === sku);

      const eligible = discountableLines(matching);

      if (eligible.length === 0) {
        return state;
      }

      const totalQuantity = Array.reduce(eligible, Rational.fromBigInt(0n), (sum, line) =>
        Rational.sum(sum, line.quantity.value),
      );

      const setSize = Rational.fromBigInt(BigInt(buyQuantity + getQuantity));
      const quotient = Rational.divideUnsafe(totalQuantity, setSize);
      const freeQuantity = (quotient.numerator / quotient.denominator) * BigInt(getQuantity);

      if (freeQuantity <= 0n) {
        return state;
      }

      const sorted = Array.sortWith(eligible, (line) => line.unitPrice, Money.Order);

      const adjustments = yield* allocateFreeUnits(
        sorted,
        0,
        Rational.fromBigInt(freeQuantity),
        id,
        label,
      );

      return appendAdjustments(state, adjustments);
    });

const selectTier = (
  tiers: ReadonlyArray<VolumeTier>,
  quantity: Rational.Rational,
): Option.Option<VolumeTier> =>
  Array.reduce(tiers, Option.none<VolumeTier>(), (best, tier) => {
    const threshold = toRational(tier.minimumQuantity);

    if (Rational.isGreaterThan(threshold, quantity)) {
      return best;
    }

    return Option.match(best, {
      onNone: () => Option.some(tier),
      onSome: (current) =>
        Rational.isGreaterThanOrEqualTo(threshold, toRational(current.minimumQuantity))
          ? Option.some(tier)
          : best,
    });
  });

const lineTierAdjustments = (
  line: Model.LineItem,
  tiers: ReadonlyArray<VolumeTier>,
  id: string,
  label: string,
): Effect.Effect<ReadonlyArray<Model.Adjustment>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    if (!isDiscountableLine(line)) {
      return [];
    }

    const quantity = Quantity.toBase(line.quantity);
    const tier = selectTier(tiers, quantity);

    if (Option.isNone(tier)) {
      return [];
    }

    const base = yield* Ledger.lineGross(line);
    const amount = yield* Money.multiply(base, toRate(tier.value.percent));

    if (!Money.isPositive(amount)) {
      return [];
    }

    return [makeAdjustment(`${id}:${line.id}`, label, amount, line.id)];
  });

export const tieredVolume =
  (
    tiers: ReadonlyArray<VolumeTier>,
    label = "Volume discount",
    id = "discount-tiered-volume",
  ): DiscountRule<CurrencyMismatchError> =>
  (state) =>
    Effect.gen(function* () {
      const adjustments = yield* Effect.forEach(
        state.lines,
        (line) => lineTierAdjustments(line, tiers, id, label),
        { concurrency: 1 },
      );

      return appendAdjustments(state, Array.flatten(adjustments));
    });

const lineWeights = (
  state: Model.PricingState,
  lines: ReadonlyArray<Model.LineItem>,
): Effect.Effect<ReadonlyArray<bigint>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const grosses = yield* Effect.forEach(lines, (line) => Ledger.lineGross(line), {
      concurrency: 1,
    });

    const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

    const weights = Array.map(
      grosses,
      (gross) => Money.abs(gross).amount * state.currency.base ** BigInt(maxScale - gross.scale),
    );

    const hasPositive = Array.some(weights, (weight) => weight > 0n);

    return hasPositive ? weights : Array.map(lines, () => 1n);
  });

const allocateAdjustment = (
  adjustment: Model.Adjustment,
  lines: ReadonlyArray<Model.LineItem>,
  weights: ReadonlyArray<Ratio>,
  strategy: RemainderStrategy,
): Effect.Effect<ReadonlyArray<Model.Adjustment>, InvalidRatiosError> => {
  if (adjustment.lineId !== undefined) {
    return Effect.succeed([adjustment]);
  }

  if (lines.length === 0) {
    return Effect.succeed([]);
  }

  return Effect.map(AllocateApi.allocate(adjustment.amount, weights, strategy), (shares) =>
    Array.flatMap(shares, (share, index) => {
      const line = lines[index];

      if (line === undefined || Money.isZero(share)) {
        return [];
      }

      return [
        Model.Adjustment.make({
          id: `${adjustment.id}:${line.id}`,
          label: adjustment.label,
          amount: share,
          lineId: line.id,
        }),
      ];
    }),
  );
};

const allocateState = (
  state: Model.PricingState,
  strategy: RemainderStrategy,
): Effect.Effect<Model.PricingState, CurrencyMismatchError | InvalidRatiosError> =>
  Effect.gen(function* () {
    if (state.lines.length === 0 || state.adjustments.length === 0) {
      return state;
    }

    const lines = discountableLines(state.lines);

    if (lines.length === 0) {
      return updateState(
        state,
        Array.filter(state.adjustments, (adjustment) => adjustment.lineId !== undefined),
      );
    }

    const weights = yield* lineWeights(state, lines);

    const allocated = yield* Effect.forEach(
      state.adjustments,
      (adjustment) => allocateAdjustment(adjustment, lines, weights, strategy),
      { concurrency: 1 },
    );

    return updateState(state, Array.flatten(allocated));
  });

export const proRata =
  <E, R>(
    rule: DiscountRule<E, R>,
    strategy: RemainderStrategy = "highest-value",
  ): DiscountRule<E | CurrencyMismatchError | InvalidRatiosError, R> =>
  (state) =>
    Effect.gen(function* () {
      const result = yield* rule(state);

      return yield* allocateState(result, strategy);
    });

export const allocate = proRata;
