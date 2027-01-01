import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Diff from "../../src/Diff.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import { EUR } from "../../src/money/currencies/EUR.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { Currency } from "../../src/money/Currency.ts";
import * as Money from "../../src/money/Money.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (amount: bigint, currency: Currency = USD, scale = 2): Money.Money<string> =>
  Effect.runSync(Money.make(currency, amount, scale));

const makeLine = (id: string, unitPrice: bigint, name = id, quantity = 1): Model.LineItem =>
  Model.LineItem.make({
    id,
    name,
    quantity: Count.each(quantity),
    unitPrice: makeMoney(unitPrice),
    modifiers: [],
  });

const makeAdjustment = (id: string, amount: bigint, label = id): Model.Adjustment =>
  Model.Adjustment.make({
    id,
    label,
    amount: makeMoney(amount),
  });

const makeTaxLine = (
  id: string,
  amount: bigint,
  included = false,
  rate = 0.1,
  base = 1000n,
): Model.TaxLine =>
  Model.TaxLine.make({
    id,
    name: `Tax ${id}`,
    rate,
    base: makeMoney(base),
    amount: makeMoney(amount),
    included,
  });

const makeFee = (
  id: string,
  amount: bigint,
  isTaxable = false,
  isDiscountable = true,
): Model.FeeLine =>
  Model.FeeLine.make({
    id,
    name: `Fee ${id}`,
    amount: makeMoney(amount),
    isTaxable,
    isDiscountable,
  });

const makeTotals = (currency: Currency, grandTotal: bigint): Model.Totals =>
  Model.Totals.make({
    gross: makeMoney(grandTotal, currency),
    discounts: makeMoney(0n, currency),
    fees: makeMoney(0n, currency),
    tax: makeMoney(0n, currency),
    rounding: makeMoney(0n, currency),
    tip: makeMoney(0n, currency),
    grandTotal: makeMoney(grandTotal, currency),
  });

const makeReceipt = (
  lines: ReadonlyArray<Model.LineItem> = [],
  adjustments: ReadonlyArray<Model.Adjustment> = [],
  taxLines: ReadonlyArray<Model.TaxLine> = [],
  fees: ReadonlyArray<Model.FeeLine> = [],
  grandTotal = 0n,
  currency: Currency = USD,
): Model.ReceiptSnapshot =>
  Model.ReceiptSnapshot.make({
    currency,
    lines,
    adjustments,
    taxLines,
    fees,
    tips: [],
    rounding: [],
    totals: makeTotals(currency, grandTotal),
  });

const isEmptyDiff = (result: Diff.ReceiptDiff): boolean =>
  result.addedLines.length === 0 &&
  result.removedLines.length === 0 &&
  result.changedLines.length === 0 &&
  result.addedAdjustments.length === 0 &&
  result.removedAdjustments.length === 0 &&
  result.changedAdjustments.length === 0 &&
  result.addedTaxLines.length === 0 &&
  result.removedTaxLines.length === 0 &&
  result.changedTaxLines.length === 0 &&
  result.addedFees.length === 0 &&
  result.removedFees.length === 0 &&
  result.changedFees.length === 0 &&
  Money.isZero(result.grandTotalDelta);

interface RawLine {
  readonly unitPrice: bigint;
  readonly quantity: number;
}

interface RawAdjustment {
  readonly amount: bigint;
}

interface RawTaxLine {
  readonly base: bigint;
  readonly amount: bigint;
  readonly included: boolean;
}

interface RawFee {
  readonly amount: bigint;
  readonly isTaxable: boolean;
  readonly isDiscountable: boolean;
}

interface RawRounding {
  readonly amount: bigint;
}

interface RawSnapshot {
  readonly lines: ReadonlyArray<RawLine>;
  readonly adjustments: ReadonlyArray<RawAdjustment>;
  readonly taxLines: ReadonlyArray<RawTaxLine>;
  readonly fees: ReadonlyArray<RawFee>;
  readonly rounding: ReadonlyArray<RawRounding>;
  readonly tip: bigint;
}

const unitPriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 100n, maximum: 5000n })),
);

const quantityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
);

const adjustmentAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 1000n })),
);

const taxBaseArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n })),
);

const taxAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n })),
);

const feeAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n })),
);

const roundingAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -50n, maximum: 50n })),
);

const tipArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n })),
);

const booleanArb = Arbitrary.schema(Schema.Boolean);

const rawLineArb: Arbitrary.Arbitrary<RawLine> = Arbitrary.map(
  Arbitrary.all([unitPriceArb, quantityArb]),
  ([unitPrice, quantity]) => ({ unitPrice, quantity }),
);

const rawAdjustmentArb: Arbitrary.Arbitrary<RawAdjustment> = Arbitrary.map(
  adjustmentAmountArb,
  (amount) => ({ amount }),
);

const rawTaxLineArb: Arbitrary.Arbitrary<RawTaxLine> = Arbitrary.map(
  Arbitrary.all([taxBaseArb, taxAmountArb, booleanArb]),
  ([base, amount, included]) => ({ base, amount, included }),
);

const rawFeeArb: Arbitrary.Arbitrary<RawFee> = Arbitrary.map(
  Arbitrary.all([feeAmountArb, booleanArb, booleanArb]),
  ([amount, isTaxable, isDiscountable]) => ({ amount, isTaxable, isDiscountable }),
);

const rawRoundingArb: Arbitrary.Arbitrary<RawRounding> = Arbitrary.map(
  roundingAmountArb,
  (amount) => ({ amount }),
);

const rawSnapshotArb: Arbitrary.Arbitrary<RawSnapshot> = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.array(rawLineArb, { minLength: 0, maxLength: 3 }),
    Arbitrary.array(rawAdjustmentArb, { minLength: 0, maxLength: 3 }),
    Arbitrary.array(rawTaxLineArb, { minLength: 0, maxLength: 3 }),
    Arbitrary.array(rawFeeArb, { minLength: 0, maxLength: 3 }),
    Arbitrary.array(rawRoundingArb, { minLength: 0, maxLength: 2 }),
    tipArb,
  ]),
  ([lines, adjustments, taxLines, fees, rounding, tip]) => ({
    lines,
    adjustments,
    taxLines,
    fees,
    rounding,
    tip,
  }),
);

const makeArbitraryReceipt = (raw: RawSnapshot): Model.ReceiptSnapshot => {
  const lines = Array.map(raw.lines, (line, index) =>
    makeLine(`line-${index + 1}`, line.unitPrice, `Line ${index + 1}`, line.quantity),
  );

  const adjustments = Array.map(raw.adjustments, (adjustment, index) =>
    makeAdjustment(`adjustment-${index + 1}`, adjustment.amount, `Adjustment ${index + 1}`),
  );

  const taxLines = Array.map(raw.taxLines, (taxLine, index) =>
    Model.TaxLine.make({
      id: `tax-${index + 1}`,
      name: `Tax ${index + 1}`,
      rate: 0.1,
      base: makeMoney(taxLine.base),
      amount: makeMoney(taxLine.amount),
      included: taxLine.included,
    }),
  );

  const fees = Array.map(raw.fees, (fee, index) =>
    makeFee(`fee-${index + 1}`, fee.amount, fee.isTaxable, fee.isDiscountable),
  );

  const rounding = Array.map(raw.rounding, (line, index) =>
    Model.RoundingLine.make({
      id: `rounding-${index + 1}`,
      amount: makeMoney(line.amount),
    }),
  );

  const grossAmount = Array.reduce(
    raw.lines,
    0n,
    (total, line) => total + line.unitPrice * BigInt(line.quantity),
  );

  const discountAmount = Array.reduce(
    raw.adjustments,
    0n,
    (total, adjustment) => total + adjustment.amount,
  );

  const taxAmount = Array.reduce(raw.taxLines, 0n, (total, taxLine) => total + taxLine.amount);

  const feeAmount = Array.reduce(raw.fees, 0n, (total, fee) => total + fee.amount);

  const roundingAmount = Array.reduce(raw.rounding, 0n, (total, line) => total + line.amount);

  const grandTotalAmount =
    grossAmount - discountAmount + feeAmount + taxAmount + roundingAmount + raw.tip;

  return Model.ReceiptSnapshot.make({
    currency: USD,
    lines,
    adjustments,
    taxLines,
    fees,
    tips: [
      Model.TipLine.make({
        id: "tip-1",
        amount: makeMoney(raw.tip),
      }),
    ],
    rounding,
    totals: Model.Totals.make({
      gross: makeMoney(grossAmount),
      discounts: makeMoney(discountAmount),
      fees: makeMoney(feeAmount),
      tax: makeMoney(taxAmount),
      rounding: makeMoney(roundingAmount),
      tip: makeMoney(raw.tip),
      grandTotal: makeMoney(grandTotalAmount),
    }),
  });
};

describe("receipt diff", () => {
  it.effect("reports no changes for an identical receipt", () =>
    Effect.gen(function* () {
      const receipt = makeReceipt(
        [makeLine("line-1", 1000n)],
        [makeAdjustment("adjustment-1", 100n)],
        [makeTaxLine("tax-1", 90n)],
        [makeFee("fee-1", 50n)],
        1040n,
      );

      const result = yield* Diff.diff(receipt, receipt);

      expect(isEmptyDiff(result)).toBe(true);
      expect(result.grandTotalDelta.amount).toBe(0n);
      expect(result.grandTotalDelta.scale).toBe(2);
    }),
  );

  it.effect("classifies added, removed, changed, and unchanged lines", () =>
    Effect.gen(function* () {
      const before = makeReceipt(
        [makeLine("line-1", 1000n), makeLine("line-2", 2000n), makeLine("line-3", 3000n)],
        [],
        [],
        [],
        6000n,
      );

      const after = makeReceipt(
        [makeLine("line-1", 1200n), makeLine("line-3", 3000n), makeLine("line-4", 4000n)],
        [],
        [],
        [],
        8200n,
      );

      const result = yield* Diff.diff(before, after);

      expect(Array.map(result.addedLines, (line) => line.id)).toEqual(["line-4"]);
      expect(Array.map(result.removedLines, (line) => line.id)).toEqual(["line-2"]);
      expect(result.changedLines.length).toBe(1);
      expect(result.changedLines[0]?.before.id).toBe("line-1");
      expect(result.changedLines[0]?.before.unitPrice.amount).toBe(1000n);
      expect(result.changedLines[0]?.after.unitPrice.amount).toBe(1200n);
      expect(result.grandTotalDelta.amount).toBe(2200n);
    }),
  );

  it.effect("classifies adjustments, tax lines, and fees", () =>
    Effect.gen(function* () {
      const before = makeReceipt(
        [],
        [makeAdjustment("adjustment-1", 100n), makeAdjustment("adjustment-2", 200n)],
        [makeTaxLine("tax-1", 90n), makeTaxLine("tax-2", 180n)],
        [makeFee("fee-1", 50n), makeFee("fee-2", 75n)],
        1200n,
      );

      const after = makeReceipt(
        [],
        [makeAdjustment("adjustment-1", 150n), makeAdjustment("adjustment-3", 300n)],
        [makeTaxLine("tax-1", 95n), makeTaxLine("tax-3", 200n)],
        [makeFee("fee-1", 60n), makeFee("fee-3", 80n)],
        1400n,
      );

      const result = yield* Diff.diff(before, after);

      expect(Array.map(result.addedAdjustments, (item) => item.id)).toEqual(["adjustment-3"]);
      expect(Array.map(result.removedAdjustments, (item) => item.id)).toEqual(["adjustment-2"]);
      expect(result.changedAdjustments.length).toBe(1);
      expect(result.changedAdjustments[0]?.before.amount.amount).toBe(100n);
      expect(result.changedAdjustments[0]?.after.amount.amount).toBe(150n);

      expect(Array.map(result.addedTaxLines, (item) => item.id)).toEqual(["tax-3"]);
      expect(Array.map(result.removedTaxLines, (item) => item.id)).toEqual(["tax-2"]);
      expect(result.changedTaxLines.length).toBe(1);
      expect(result.changedTaxLines[0]?.before.amount.amount).toBe(90n);
      expect(result.changedTaxLines[0]?.after.amount.amount).toBe(95n);

      expect(Array.map(result.addedFees, (item) => item.id)).toEqual(["fee-3"]);
      expect(Array.map(result.removedFees, (item) => item.id)).toEqual(["fee-2"]);
      expect(result.changedFees.length).toBe(1);
      expect(result.changedFees[0]?.before.amount.amount).toBe(50n);
      expect(result.changedFees[0]?.after.amount.amount).toBe(60n);
      expect(result.grandTotalDelta.amount).toBe(200n);
    }),
  );

  it.effect("computes signed grand total deltas for increases and decreases", () =>
    Effect.gen(function* () {
      const before = makeReceipt([], [], [], [], 1000n);
      const after = makeReceipt([], [], [], [], 1250n);

      const increase = yield* Diff.diff(before, after);
      const decrease = yield* Diff.diff(after, before);

      expect(increase.grandTotalDelta.amount).toBe(250n);
      expect(decrease.grandTotalDelta.amount).toBe(-250n);
    }),
  );

  it.effect("fails when receipts use different currencies", () =>
    Effect.gen(function* () {
      const before = makeReceipt([], [], [], [], 1000n, USD);
      const after = makeReceipt([], [], [], [], 1000n, EUR);

      const error = yield* Diff.diff(before, after).pipe(Effect.flip);

      expect(Predicate.isTagged(error, "CurrencyMismatchError")).toBe(true);
    }),
  );

  it.effect("round-trips ReceiptDiff through Schema", () =>
    Effect.gen(function* () {
      const before = makeReceipt(
        [makeLine("line-1", 1000n), makeLine("line-2", 500n)],
        [makeAdjustment("adjustment-1", 100n)],
        [makeTaxLine("tax-1", 90n)],
        [makeFee("fee-1", 50n)],
        1540n,
      );

      const after = makeReceipt(
        [makeLine("line-1", 1200n), makeLine("line-3", 700n)],
        [makeAdjustment("adjustment-1", 150n), makeAdjustment("adjustment-2", 25n)],
        [makeTaxLine("tax-1", 95n)],
        [makeFee("fee-1", 60n), makeFee("fee-2", 10n)],
        1890n,
      );

      const result = yield* Diff.diff(before, after);
      const encoded = yield* Schema.encodeEffect(Diff.ReceiptDiff)(result);
      const decoded = yield* Schema.decodeEffect(Diff.ReceiptDiff)(encoded);

      expect(Equal.equals(decoded, result)).toBe(true);
    }),
  );
});

describe("receipt diff property invariants", () => {
  it.effect.prop(
    "has empty change lists and zero delta for identical receipts",
    { raw: rawSnapshotArb },
    ({ raw }) => {
      const receipt = makeArbitraryReceipt(raw);

      return Effect.gen(function* () {
        const result = yield* Diff.diff(receipt, receipt);

        return isEmptyDiff(result) && result.grandTotalDelta.amount === 0n;
      });
    },
    { arbitrary: { runs: 40, seed: "recipt-core-diff" } },
  );

  it.effect.prop(
    "conserves grand totals with the reported delta",
    { value: Arbitrary.all([rawSnapshotArb, rawSnapshotArb]) },
    ({ value: [beforeRaw, afterRaw] }) => {
      const before = makeArbitraryReceipt(beforeRaw);
      const after = makeArbitraryReceipt(afterRaw);

      return Effect.gen(function* () {
        const result = yield* Diff.diff(before, after);
        const reconstructed = yield* Money.add(before.totals.grandTotal, result.grandTotalDelta);

        return Money.equal(reconstructed, after.totals.grandTotal);
      });
    },
    { arbitrary: { runs: 40, seed: "recipt-core-diff" } },
  );
});
