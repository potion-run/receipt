import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { PricingError } from "../../src/Error.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Marketplace from "../../src/Marketplace.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import { USD } from "../../src/money/currencies/USD.ts";
import type { CurrencyMismatchError } from "../../src/money/Error.ts";
import * as Money from "../../src/money/Money.ts";
import * as Count from "../../src/units/Count.ts";

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

interface RawLine {
  readonly unitPrice: bigint;
  readonly quantity: number;
  readonly vendorIndex: number;
}

interface RawRule {
  readonly commissionPercent: number;
  readonly commissionFixed: bigint;
  readonly facilitatorWithholdsTax: boolean;
}

interface RawProcessorFee {
  readonly percent: number;
  readonly fixed: bigint;
}

interface MarketplaceCase {
  readonly lines: ReadonlyArray<RawLine>;
  readonly rules: ReadonlyArray<RawRule>;
  readonly discount: bigint;
  readonly tax: bigint;
  readonly includedTax: boolean;
  readonly fee: bigint;
  readonly tip: bigint;
  readonly rounding: bigint;
  readonly processorFee?: RawProcessorFee;
}

const unitPriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1000n, maximum: 50000n })),
);

const quantityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
);

const vendorIndexArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
);

const rawLineArb: Arbitrary.Arbitrary<RawLine> = Arbitrary.map(
  Arbitrary.all([unitPriceArb, quantityArb, vendorIndexArb]),
  ([unitPrice, quantity, vendorIndex]) => ({ unitPrice, quantity, vendorIndex }),
);

const commissionPercents: ReadonlyArray<number> = [0, 2.5, 5, 10, 15, 25];

const commissionPercentArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: commissionPercents.length - 1 })),
  ),
  (index) => commissionPercents[index] ?? 0,
);

const commissionFixedArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 300n })),
);

const booleanArb = Arbitrary.schema(Schema.Boolean);

const rawRuleArb: Arbitrary.Arbitrary<RawRule> = Arbitrary.map(
  Arbitrary.all([commissionPercentArb, commissionFixedArb, booleanArb]),
  ([commissionPercent, commissionFixed, facilitatorWithholdsTax]) => ({
    commissionPercent,
    commissionFixed,
    facilitatorWithholdsTax,
  }),
);

const discountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 500n })),
);

const taxArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 1000n })),
);

const feeArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 400n })),
);

const tipArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 600n })),
);

const roundingArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: -50n, maximum: 50n })),
);

const processorPercents: ReadonlyArray<number> = [0, 1.5, 2.9, 3.5];

const processorPercentArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: processorPercents.length - 1 })),
  ),
  (index) => processorPercents[index] ?? 0,
);

const processorFixedArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 150n })),
);

const rawProcessorFeeArb: Arbitrary.Arbitrary<RawProcessorFee> = Arbitrary.map(
  Arbitrary.all([processorPercentArb, processorFixedArb]),
  ([percent, fixed]) => ({ percent, fixed }),
);

const marketplaceCaseArb: Arbitrary.Arbitrary<MarketplaceCase> = Arbitrary.map(
  Arbitrary.all([
    Arbitrary.array(rawLineArb, { minLength: 1, maxLength: 4 }),
    Arbitrary.array(rawRuleArb, { minLength: 1, maxLength: 3 }),
    discountArb,
    taxArb,
    booleanArb,
    feeArb,
    tipArb,
    roundingArb,
    booleanArb,
    rawProcessorFeeArb,
  ]),
  ([
    lines,
    rules,
    discount,
    tax,
    includedTax,
    fee,
    tip,
    rounding,
    hasProcessorFee,
    processorFee,
  ]) => ({
    lines,
    rules,
    discount,
    tax,
    includedTax,
    fee,
    tip,
    rounding,
    processorFee: hasProcessorFee ? processorFee : undefined,
  }),
);

const buildReceipt = (value: MarketplaceCase): Effect.Effect<Model.ReceiptSnapshot, PricingError> =>
  Effect.gen(function* () {
    const lines = Array.map(value.lines, (line, index) =>
      Model.LineItem.make({
        id: `line-${index + 1}`,
        name: `Item ${index + 1}`,
        quantity: Count.each(line.quantity),
        unitPrice: money(line.unitPrice),
        modifiers: [],
      }),
    );

    const adjustments: ReadonlyArray<Model.Adjustment> =
      value.discount > 0n
        ? [
            Model.Adjustment.make({
              id: "discount-1",
              label: "Discount",
              amount: money(value.discount),
            }),
          ]
        : [];

    const taxLines: ReadonlyArray<Model.TaxLine> =
      value.tax > 0n
        ? [
            Model.TaxLine.make({
              id: "tax-1",
              name: "Tax",
              rate: 0.1,
              base: money(value.tax),
              amount: money(value.tax),
              included: value.includedTax,
            }),
          ]
        : [];

    const fees: ReadonlyArray<Model.FeeLine> =
      value.fee > 0n
        ? [
            Model.FeeLine.make({
              id: "fee-1",
              name: "Fee",
              amount: money(value.fee),
              isTaxable: false,
              isDiscountable: false,
            }),
          ]
        : [];

    const tips: ReadonlyArray<Model.TipLine> =
      value.tip > 0n ? [Model.TipLine.make({ id: "tip-1", amount: money(value.tip) })] : [];

    const rounding: ReadonlyArray<Model.RoundingLine> =
      value.rounding !== 0n
        ? [Model.RoundingLine.make({ id: "rounding-1", amount: money(value.rounding) })]
        : [];

    const state = Model.PricingState.make({
      currency: USD,
      lines,
      adjustments,
      taxLines,
      fees,
      tips,
      rounding,
    });

    const totals = yield* Ledger.totals(state);

    return Model.ReceiptSnapshot.make({
      currency: USD,
      lines,
      adjustments,
      taxLines,
      fees,
      tips,
      rounding,
      totals,
    });
  });

const sumMoney = (
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> =>
  Effect.reduce(
    amounts,
    () => money(0n),
    (total, amount) => Money.add(total, amount),
  );

describe("Marketplace split accounting", () => {
  it.effect.prop(
    "preserves the grand-total accounting identity for arbitrary receipts",
    { value: marketplaceCaseArb },
    ({ value }) =>
      Effect.gen(function* () {
        const receipt = yield* buildReceipt(value);

        const rules = Array.map(value.rules, (rule, index) => ({
          vendorId: `vendor-${index + 1}`,
          commissionPercent: rule.commissionPercent,
          commissionFixed: money(rule.commissionFixed),
          facilitatorWithholdsTax: rule.facilitatorWithholdsTax,
        }));

        const lineVendorMap: Record<string, string> = {};

        for (const [index, line] of value.lines.entries()) {
          const vendorIndex = line.vendorIndex % rules.length;
          lineVendorMap[`line-${index + 1}`] = `vendor-${vendorIndex + 1}`;
        }

        const processorFee =
          value.processorFee === undefined
            ? undefined
            : {
                percent: value.processorFee.percent,
                fixed: money(value.processorFee.fixed),
              };

        const breakdown = yield* Marketplace.splitReceipt(
          receipt,
          lineVendorMap,
          rules,
          processorFee,
        );

        const netPayouts = yield* sumMoney(
          Array.map(breakdown.payouts, (payout) => payout.netPayout),
        );

        const processorShares = yield* sumMoney(
          Array.map(breakdown.payouts, (payout) => payout.processorFee),
        );

        const total = yield* sumMoney([
          netPayouts,
          breakdown.totalPlatformCommission,
          breakdown.totalProcessorFee,
          breakdown.facilitatorTaxWithheld,
        ]);

        return (
          Money.equal(total, receipt.totals.grandTotal) &&
          Money.equal(processorShares, breakdown.totalProcessorFee) &&
          breakdown.payouts.length > 0
        );
      }),
    { arbitrary: { runs: 50, seed: "recipt-marketplace" } },
  );

  it.effect("computes exact vendor commissions, withholding, and pro-rata processor fees", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt({
        lines: [
          { unitPrice: 10000n, quantity: 1, vendorIndex: 0 },
          { unitPrice: 20000n, quantity: 1, vendorIndex: 1 },
        ],
        rules: [],
        discount: 0n,
        tax: 3000n,
        includedTax: false,
        fee: 0n,
        tip: 0n,
        rounding: 0n,
      });

      const rules: ReadonlyArray<Marketplace.VendorSplitRule> = [
        {
          vendorId: "vendor-a",
          commissionPercent: 10,
          commissionFixed: money(100n),
          facilitatorWithholdsTax: true,
        },
        {
          vendorId: "vendor-b",
          commissionPercent: 20,
          commissionFixed: money(0n),
          facilitatorWithholdsTax: false,
        },
      ];

      const breakdown = yield* Marketplace.splitReceipt(
        receipt,
        { "line-1": "vendor-a", "line-2": "vendor-b" },
        rules,
        {
          percent: 2.9,
          fixed: money(30n),
        },
      );

      expect(Array.map(breakdown.payouts, (payout) => payout.vendorId)).toEqual([
        "vendor-a",
        "vendor-b",
      ]);
      expect(Array.map(breakdown.payouts, (payout) => payout.commission.amount)).toEqual([
        1100n,
        4000n,
      ]);
      expect(Array.map(breakdown.payouts, (payout) => payout.taxWithheld.amount)).toEqual([
        1000n,
        0n,
      ]);
      expect(Array.map(breakdown.payouts, (payout) => payout.processorFee.amount)).toEqual([
        329n,
        658n,
      ]);
      expect(Array.map(breakdown.payouts, (payout) => payout.netPayout.amount)).toEqual([
        8571n,
        17342n,
      ]);
      expect(breakdown.totalPlatformCommission.amount).toBe(5100n);
      expect(breakdown.totalProcessorFee.amount).toBe(987n);
      expect(breakdown.facilitatorTaxWithheld.amount).toBe(1000n);
    }),
  );

  it.effect("accepts a Map vendor lookup and defaults missing optional rules", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt({
        lines: [{ unitPrice: 5000n, quantity: 1, vendorIndex: 0 }],
        rules: [],
        discount: 0n,
        tax: 500n,
        includedTax: false,
        fee: 0n,
        tip: 0n,
        rounding: 0n,
      });

      const lineVendorMap = new Map<string, string>([["line-1", "vendor-a"]]);

      const breakdown = yield* Marketplace.splitReceipt(receipt, lineVendorMap, [
        { vendorId: "vendor-a", commissionPercent: 10 },
      ]);

      const payout = breakdown.payouts[0];

      expect(payout).toBeDefined();
      expect(payout?.gross.amount).toBe(5000n);
      expect(payout?.commission.amount).toBe(500n);
      expect(payout?.netPayout.amount).toBe(5000n);
      expect(Money.isZero(breakdown.totalProcessorFee)).toBe(true);
      expect(Money.isZero(breakdown.facilitatorTaxWithheld)).toBe(true);
    }),
  );

  it.effect("withholds included tax when the facilitator is responsible", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt({
        lines: [{ unitPrice: 10000n, quantity: 1, vendorIndex: 0 }],
        rules: [],
        discount: 0n,
        tax: 1000n,
        includedTax: true,
        fee: 0n,
        tip: 0n,
        rounding: 0n,
      });

      const breakdown = yield* Marketplace.splitReceipt(receipt, { "line-1": "vendor-a" }, [
        { vendorId: "vendor-a", facilitatorWithholdsTax: true },
      ]);

      const payout = breakdown.payouts[0];

      const total = yield* sumMoney([
        payout?.netPayout ?? money(0n),
        breakdown.totalPlatformCommission,
        breakdown.totalProcessorFee,
        breakdown.facilitatorTaxWithheld,
      ]);

      expect(breakdown.facilitatorTaxWithheld.amount).toBe(1000n);
      expect(payout?.netPayout.amount).toBe(9000n);
      expect(Money.equal(total, receipt.totals.grandTotal)).toBe(true);
    }),
  );

  it.effect("attributes line-scoped tax to the owning vendor", () =>
    Effect.gen(function* () {
      const lines: ReadonlyArray<Model.LineItem> = [
        Model.LineItem.make({
          id: "line-1",
          name: "Item 1",
          quantity: Count.each(1),
          unitPrice: money(10000n),
          modifiers: [],
        }),
        Model.LineItem.make({
          id: "line-2",
          name: "Item 2",
          quantity: Count.each(1),
          unitPrice: money(10000n),
          modifiers: [],
        }),
      ];

      const taxLines: ReadonlyArray<Model.TaxLine> = [
        Model.TaxLine.make({
          id: "line-1:tax",
          name: "Tax",
          rate: 0.1,
          base: money(10000n),
          amount: money(1000n),
          included: false,
        }),
      ];

      const state = Model.PricingState.make({
        currency: USD,
        lines,
        adjustments: [],
        taxLines,
        fees: [],
        tips: [],
        rounding: [],
      });

      const receipt = yield* Ledger.totals(state).pipe(
        Effect.map((totals) =>
          Model.ReceiptSnapshot.make({
            currency: USD,
            lines,
            adjustments: [],
            taxLines,
            fees: [],
            tips: [],
            rounding: [],
            totals,
          }),
        ),
      );

      const breakdown = yield* Marketplace.splitReceipt(
        receipt,
        { "line-1": "vendor-a", "line-2": "vendor-b" },
        [
          { vendorId: "vendor-a", facilitatorWithholdsTax: true },
          { vendorId: "vendor-b", facilitatorWithholdsTax: true },
        ],
      );

      expect(Array.map(breakdown.payouts, (payout) => payout.taxWithheld.amount)).toEqual([
        1000n,
        0n,
      ]);
    }),
  );

  it.effect("rejects receipts with unmapped lines", () =>
    Effect.gen(function* () {
      const receipt = yield* buildReceipt({
        lines: [{ unitPrice: 1000n, quantity: 1, vendorIndex: 0 }],
        rules: [],
        discount: 0n,
        tax: 0n,
        includedTax: false,
        fee: 0n,
        tip: 0n,
        rounding: 0n,
      });

      const result = yield* Marketplace.splitReceipt(receipt, {}, [{ vendorId: "vendor-a" }]).pipe(
        Effect.exit,
      );

      expect(result._tag).toBe("Failure");
    }),
  );
});
