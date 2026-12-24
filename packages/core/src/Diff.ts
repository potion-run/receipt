import type { CurrencyMismatchError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Model from "./Model.ts";

interface Identified {
  readonly id: string;
}

interface ChangePair<A> {
  readonly before: A;
  readonly after: A;
}

export class LineChange extends Schema.Class<LineChange, { readonly brand: unique symbol }>(
  "LineChange",
)({
  before: Model.LineItem,
  after: Model.LineItem,
}) {}

export class AdjustmentChange extends Schema.Class<
  AdjustmentChange,
  { readonly brand: unique symbol }
>("AdjustmentChange")({
  before: Model.Adjustment,
  after: Model.Adjustment,
}) {}

export class TaxLineChange extends Schema.Class<TaxLineChange, { readonly brand: unique symbol }>(
  "TaxLineChange",
)({
  before: Model.TaxLine,
  after: Model.TaxLine,
}) {}

export class FeeChange extends Schema.Class<FeeChange, { readonly brand: unique symbol }>(
  "FeeChange",
)({
  before: Model.FeeLine,
  after: Model.FeeLine,
}) {}

export class ReceiptDiff extends Schema.Class<ReceiptDiff, { readonly brand: unique symbol }>(
  "ReceiptDiff",
)({
  addedLines: Schema.Array(Model.LineItem),
  removedLines: Schema.Array(Model.LineItem),
  changedLines: Schema.Array(LineChange),
  addedAdjustments: Schema.Array(Model.Adjustment),
  removedAdjustments: Schema.Array(Model.Adjustment),
  changedAdjustments: Schema.Array(AdjustmentChange),
  addedTaxLines: Schema.Array(Model.TaxLine),
  removedTaxLines: Schema.Array(Model.TaxLine),
  changedTaxLines: Schema.Array(TaxLineChange),
  addedFees: Schema.Array(Model.FeeLine),
  removedFees: Schema.Array(Model.FeeLine),
  changedFees: Schema.Array(FeeChange),
  grandTotalDelta: Money.Schema,
}) {}

const addedItems = <A extends Identified>(
  before: ReadonlyArray<A>,
  after: ReadonlyArray<A>,
): ReadonlyArray<A> =>
  Array.filter(
    after,
    (candidate) => !Array.some(before, (existing) => existing.id === candidate.id),
  );

const removedItems = <A extends Identified>(
  before: ReadonlyArray<A>,
  after: ReadonlyArray<A>,
): ReadonlyArray<A> =>
  Array.filter(
    before,
    (candidate) => !Array.some(after, (existing) => existing.id === candidate.id),
  );

const changedItems = <A extends Identified>(
  before: ReadonlyArray<A>,
  after: ReadonlyArray<A>,
): ReadonlyArray<ChangePair<A>> =>
  Array.flatMap(before, (beforeItem) => {
    const afterItem = Option.getOrUndefined(
      Array.findFirst(after, (candidate) => candidate.id === beforeItem.id),
    );

    if (afterItem === undefined || Equal.equals(beforeItem, afterItem)) {
      return [];
    }

    return [{ before: beforeItem, after: afterItem }];
  });

export const diff = (
  before: Model.ReceiptSnapshot,
  after: Model.ReceiptSnapshot,
): Effect.Effect<ReceiptDiff, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const grandTotalDelta = yield* Money.subtract(
      after.totals.grandTotal,
      before.totals.grandTotal,
    );

    return ReceiptDiff.make({
      addedLines: addedItems(before.lines, after.lines),
      removedLines: removedItems(before.lines, after.lines),
      changedLines: Array.map(changedItems(before.lines, after.lines), (change) =>
        LineChange.make(change),
      ),
      addedAdjustments: addedItems(before.adjustments, after.adjustments),
      removedAdjustments: removedItems(before.adjustments, after.adjustments),
      changedAdjustments: Array.map(changedItems(before.adjustments, after.adjustments), (change) =>
        AdjustmentChange.make(change),
      ),
      addedTaxLines: addedItems(before.taxLines, after.taxLines),
      removedTaxLines: removedItems(before.taxLines, after.taxLines),
      changedTaxLines: Array.map(changedItems(before.taxLines, after.taxLines), (change) =>
        TaxLineChange.make(change),
      ),
      addedFees: addedItems(before.fees, after.fees),
      removedFees: removedItems(before.fees, after.fees),
      changedFees: Array.map(changedItems(before.fees, after.fees), (change) =>
        FeeChange.make(change),
      ),
      grandTotalDelta,
    });
  });
