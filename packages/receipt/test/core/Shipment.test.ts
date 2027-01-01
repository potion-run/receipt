// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import assert from "node:assert/strict";
import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Discount from "../../src/Discount.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Rule from "../../src/Rule.ts";
import * as Shipment from "../../src/Shipment.ts";
import * as Tax from "../../src/Tax.ts";
import * as Trace from "../../src/Trace.ts";
import * as Count from "../../src/units/Count.ts";
import * as Length from "../../src/units/Length.ts";
import * as Mass from "../../src/units/Mass.ts";

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const line = (
  id: string,
  unitPrice: bigint,
  quantity = 1,
  taxCategory = "standard",
  isTaxExempt?: boolean,
): Model.LineItem =>
  isTaxExempt === undefined
    ? Model.LineItem.make({
        id,
        name: id,
        quantity: Count.each(quantity),
        unitPrice: money(unitPrice),
        modifiers: [],
        taxCategory,
      })
    : Model.LineItem.make({
        id,
        name: id,
        quantity: Count.each(quantity),
        unitPrice: money(unitPrice),
        modifiers: [],
        taxCategory,
        isTaxExempt,
      });

const state = (lines: ReadonlyArray<Model.LineItem>): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines,
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const box = (
  length: ReturnType<typeof Length.cm>,
  width: ReturnType<typeof Length.cm>,
  height: ReturnType<typeof Length.cm>,
): Shipment.ShipmentDimensions => Shipment.ShipmentDimensions.make({ length, width, height });

const usTax = Tax.table(
  [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.0825)])],
  "standard",
);

const weightRate = Shipment.WeightRate.make({
  id: "weight",
  name: "Weight",
  baseFee: money(500n),
  perKilogram: money(200n),
});

const volumetricRate = Shipment.VolumetricRate.make({
  id: "volumetric",
  name: "Volumetric",
  baseFee: money(500n),
  perKilogram: money(200n),
  divisor: 5000,
});

const summarizeById = (
  summaries: ReadonlyArray<Shipment.ShipmentSummary>,
  id: string,
): Shipment.ShipmentSummary => {
  const found = Array.findFirst(summaries, (summary) => summary.shipment.id === id);

  if (Option.isNone(found)) {
    throw new Error(`Missing summary: ${id}`);
  }

  return found.value;
};

const roundTrip = <A, E>(schema: Schema.Codec<A, E, never, never>, value: A): A => {
  const encoded = Effect.runSync(Schema.encodeEffect(schema)(value));
  const decoded = Effect.runSync(Schema.decodeEffect(schema)(encoded));

  return decoded;
};

describe("shipment schemas", () => {
  it("round-trips shipments, rate specs, and summaries through Schema", () => {
    const shipment = Shipment.Shipment.make({
      id: "ship-1",
      type: "ship",
      lineIds: ["line-1"],
      weight: Mass.kg(2),
      dimensions: box(Length.cm(30), Length.cm(20), Length.cm(10)),
      method: "Standard",
      isTaxable: true,
    });

    expect(Equal.equals(roundTrip(Shipment.Shipment, shipment), shipment)).toBe(true);
    expect(Equal.equals(roundTrip(Shipment.WeightRate, weightRate), weightRate)).toBe(true);
    expect(Equal.equals(roundTrip(Shipment.VolumetricRate, volumetricRate), volumetricRate)).toBe(
      true,
    );

    const summary = Shipment.ShipmentSummary.make({
      shipment,
      fee: money(900n),
      merchandise: money(6000n),
      lineTaxBase: money(6000n),
      feeTaxBase: money(900n),
      taxBase: money(6900n),
    });

    expect(Equal.equals(roundTrip(Shipment.ShipmentSummary, summary), summary)).toBe(true);
    expect(shipment.fulfillmentType).toBe("ship");
  });
});

describe("shipping calculators", () => {
  it.effect("computes weight-based fees from Mass quantities across units", () =>
    Effect.gen(function* () {
      const rate = Shipment.WeightRate.make({
        id: "weight",
        name: "Weight",
        baseFee: money(0n),
        perKilogram: money(1000n),
        freeWeight: Mass.grams(200),
      });

      const shipment = Shipment.Shipment.make({
        id: "ship-1",
        type: "ship",
        lineIds: ["line-1"],
        weight: Mass.lb(1),
      });

      const fee = yield* Shipment.weightRate(rate)(shipment);

      expect(fee.amount).toBe(254n);

      const kilograms = yield* Shipment.dimensionalWeight(
        box(Length.cm(50), Length.cm(40), Length.cm(30)),
      );

      expect(Equal.equals(kilograms, Mass.kg(12))).toBe(true);
    }),
  );

  it.effect("chooses the greater of actual and volumetric weight", () =>
    Effect.gen(function* () {
      const shipment = Shipment.Shipment.make({
        id: "ship-1",
        type: "ship",
        lineIds: ["line-1"],
        weight: Mass.kg(1),
        dimensions: box(Length.cm(50), Length.cm(40), Length.cm(30)),
      });

      const weighted = yield* Shipment.weightCalculator(weightRate)(shipment);

      const volumetric = yield* Shipment.volumetricWeightCalculator(volumetricRate)(shipment);

      expect(weighted.amount).toBe(700n);
      expect(volumetric.amount).toBe(2900n);
    }),
  );

  it.effect("returns zero for pickup and digital fulfillments and rejects invalid dimensions", () =>
    Effect.gen(function* () {
      const pickup = Shipment.Shipment.make({
        id: "pickup-1",
        type: "pickup",
        lineIds: ["line-1"],
        weight: Mass.kg(5),
      });

      const digital = Shipment.Shipment.make({
        id: "digital-1",
        type: "digital",
        lineIds: ["line-1"],
      });

      expect((yield* Shipment.weightCalculator(weightRate)(pickup)).amount).toBe(0n);
      expect((yield* Shipment.volumetricWeightCalculator(volumetricRate)(digital)).amount).toBe(0n);

      const error = yield* Effect.flip(
        Shipment.dimensionalWeight(box(Length.cm(10), Length.cm(10), Length.cm(10)), 0),
      );

      assert(Predicate.isTagged(error, "InvalidPricingStateError"));
      expect(error.field).toBe("divisor");

      const invalidWeight = Shipment.Shipment.make({
        id: "bad",
        type: "ship",
        lineIds: ["line-1"],
        weight: Length.m(2),
      });

      const weightError = yield* Effect.flip(Shipment.weightCalculator(weightRate)(invalidWeight));

      assert(Predicate.isTagged(weightError, "InvalidPricingStateError"));
      expect(weightError.field).toBe("weight");
    }),
  );
});

describe("mixed fulfillment carts", () => {
  it.effect("computes per-shipment fees and tax bases for shipped, pickup, and digital lines", () =>
    Effect.gen(function* () {
      const lines = [
        line("line-1", 3000n, 2),
        line("line-2", 5000n),
        line("line-3", 2000n),
        line("line-4", 1500n),
      ];

      const shipments = [
        Shipment.Shipment.make({
          id: "ship-1",
          type: "ship",
          lineIds: ["line-1"],
          weight: Mass.kg(2),
          dimensions: box(Length.cm(30), Length.cm(20), Length.cm(10)),
          method: "Standard",
          isTaxable: true,
        }),
        Shipment.Shipment.make({
          id: "ship-2",
          type: "ship",
          lineIds: ["line-2"],
          weight: Mass.kg(1),
          dimensions: box(Length.cm(50), Length.cm(40), Length.cm(30)),
          method: "Express",
          isTaxable: true,
        }),
        Shipment.Shipment.make({
          id: "pickup-1",
          type: "pickup",
          lineIds: ["line-3"],
          method: "Pickup",
        }),
        Shipment.Shipment.make({
          id: "digital-1",
          type: "digital",
          lineIds: ["line-4"],
          method: "Email",
        }),
      ];

      const calculator = Shipment.volumetricWeightRate(volumetricRate);
      const pipeline = Rule.sequence(Shipment.rule(shipments, calculator), Tax.rule(usTax));
      const processed = yield* Pipeline.evaluate(pipeline, state(lines));

      const feeIds = Array.map(processed.fees, (fee) => fee.id);

      expect(feeIds).toEqual(["shipping:ship-1", "shipping:ship-2"]);
      expect(processed.fees[0]?.amount.amount).toBe(900n);
      expect(processed.fees[1]?.amount.amount).toBe(2900n);
      expect((yield* Ledger.fees(processed)).amount).toBe(3800n);
      expect(Array.map(processed.taxLines, (taxLine) => [taxLine.id, taxLine.base.amount])).toEqual(
        [
          ["line-1:sales-tax", 6000n],
          ["line-2:sales-tax", 5000n],
          ["line-3:sales-tax", 2000n],
          ["line-4:sales-tax", 1500n],
          ["shipping:ship-1:sales-tax", 900n],
          ["shipping:ship-2:sales-tax", 2900n],
        ],
      );

      const summaries = yield* Shipment.summarize(processed, shipments);
      const shipped = summarizeById(summaries, "ship-1");
      const express = summarizeById(summaries, "ship-2");
      const pickup = summarizeById(summaries, "pickup-1");
      const digital = summarizeById(summaries, "digital-1");

      expect(shipped.fee.amount).toBe(900n);
      expect(shipped.merchandise.amount).toBe(6000n);
      expect(shipped.lineTaxBase.amount).toBe(6000n);
      expect(shipped.feeTaxBase.amount).toBe(900n);
      expect(shipped.taxBase.amount).toBe(6900n);

      expect(express.fee.amount).toBe(2900n);
      expect(express.merchandise.amount).toBe(5000n);
      expect(express.lineTaxBase.amount).toBe(5000n);
      expect(express.feeTaxBase.amount).toBe(2900n);
      expect(express.taxBase.amount).toBe(7900n);

      expect(pickup.fee.amount).toBe(0n);
      expect(pickup.merchandise.amount).toBe(2000n);
      expect(pickup.lineTaxBase.amount).toBe(2000n);
      expect(pickup.feeTaxBase.amount).toBe(0n);
      expect(pickup.taxBase.amount).toBe(2000n);

      expect(digital.fee.amount).toBe(0n);
      expect(digital.merchandise.amount).toBe(1500n);
      expect(digital.lineTaxBase.amount).toBe(1500n);
      expect(digital.feeTaxBase.amount).toBe(0n);
      expect(digital.taxBase.amount).toBe(1500n);

      const plan = yield* Shipment.plan(state(lines), shipments, calculator);

      const planSummaries = new Map(
        Array.map(plan.summaries, (summary) => [summary.shipment.id, summary.fee.amount]),
      );

      expect(planSummaries.get("ship-1")).toBe(900n);
      expect(planSummaries.get("ship-2")).toBe(2900n);
      expect(planSummaries.get("pickup-1")).toBe(0n);
      expect(planSummaries.get("digital-1")).toBe(0n);
    }),
  );

  it.effect("includes taxable shipping and excludes tax-exempt lines from shipment tax bases", () =>
    Effect.gen(function* () {
      const lines = [
        line("line-1", 4000n, 1, "standard"),
        line("line-2", 3000n, 1, "standard", true),
      ];

      const shipments = [
        Shipment.Shipment.make({
          id: "ship-1",
          type: "ship",
          lineIds: ["line-1", "line-2"],
          weight: Mass.kg(1),
          isTaxable: true,
        }),
      ];

      const rate = Shipment.WeightRate.make({
        id: "flat",
        name: "Flat",
        baseFee: money(1000n),
        perKilogram: money(0n),
      });

      const processed = yield* Shipment.apply(
        state(lines),
        shipments,
        Shipment.weightCalculator(rate),
      );

      const shipmentSummary = yield* Shipment.summarize(processed, shipments);
      const summary = summarizeById(shipmentSummary, "ship-1");

      expect(summary.merchandise.amount).toBe(7000n);
      expect(summary.lineTaxBase.amount).toBe(4000n);
      expect(summary.feeTaxBase.amount).toBe(1000n);
      expect(summary.taxBase.amount).toBe(5000n);
    }),
  );

  it.effect("taxes taxable fee lines so receipt tax lines agree with shipment summaries", () =>
    Effect.gen(function* () {
      const lines = [line("line-1", 10000n, 1, "standard")];

      const shipments = [
        Shipment.Shipment.make({
          id: "ship-1",
          type: "ship",
          lineIds: ["line-1"],
          weight: Mass.kg(1),
          isTaxable: true,
        }),
      ];

      const rate = Shipment.WeightRate.make({
        id: "flat",
        name: "Flat",
        baseFee: money(1000n),
        perKilogram: money(0n),
      });

      const processed = yield* Pipeline.evaluate(
        Rule.sequence(Shipment.rule(shipments, Shipment.weightCalculator(rate)), Tax.rule(usTax)),
        state(lines),
      );

      const shipmentSummary = yield* Shipment.summarize(processed, shipments);
      const summary = summarizeById(shipmentSummary, "ship-1");

      const taxLines = processed.taxLines;

      expect(summary.lineTaxBase.amount).toBe(10000n);
      expect(summary.feeTaxBase.amount).toBe(1000n);
      expect(summary.taxBase.amount).toBe(11000n);
      expect(
        Array.map(taxLines, (taxLine) => [taxLine.id, taxLine.base.amount, taxLine.amount.amount]),
      ).toEqual([
        ["line-1:sales-tax", 10000n, 825n],
        ["shipping:ship-1:sales-tax", 1000n, 82n],
      ]);
      expect(Array.reduce(taxLines, 0n, (sum, taxLine) => sum + taxLine.base.amount)).toBe(
        summary.taxBase.amount,
      );
    }),
  );

  it.effect("allocates order-level discounts before computing shipment tax bases", () =>
    Effect.gen(function* () {
      const lines = [line("line-1", 10000n, 1, "standard"), line("line-2", 5000n, 1, "standard")];

      const shipments = [
        Shipment.Shipment.make({
          id: "ship-1",
          type: "ship",
          lineIds: ["line-1"],
          weight: Mass.kg(1),
          isTaxable: false,
        }),
        Shipment.Shipment.make({
          id: "pickup-1",
          type: "pickup",
          lineIds: ["line-2"],
        }),
      ];

      const discounted = yield* Pipeline.evaluate(
        Rule.sequence(
          Discount.proRata(Discount.fixed(money(1500n), "Coupon", "coupon")),
          Tax.rule(usTax),
        ),
        state(lines),
      );

      const summaries = yield* Shipment.summarize(discounted, shipments);
      const shipped = summarizeById(summaries, "ship-1");
      const pickup = summarizeById(summaries, "pickup-1");

      expect(shipped.lineTaxBase.amount).toBe(9000n);
      expect(shipped.taxBase.amount).toBe(9000n);
      expect(pickup.lineTaxBase.amount).toBe(4500n);
      expect(pickup.taxBase.amount).toBe(4500n);
      expect(Array.map(discounted.taxLines, (taxLine) => taxLine.base.amount)).toEqual([
        9000n,
        4500n,
      ]);
    }),
  );
});

describe("free shipping thresholds", () => {
  const shippingConfig = Shipment.WeightRate.make({
    id: "flat",
    name: "Flat",
    baseFee: money(1000n),
    perKilogram: money(0n),
  });

  const setup = () =>
    Effect.runSync(
      Shipment.apply(
        state([line("line-1", 6000n)]),
        [
          Shipment.Shipment.make({
            id: "ship-1",
            type: "ship",
            lineIds: ["line-1"],
            method: "Standard",
          }),
        ],
        Shipment.weightCalculator(shippingConfig),
      ),
    );

  it.effect("supports pre-discount and post-discount threshold modes", () =>
    Effect.gen(function* () {
      const withShipping = setup();

      const discounted = yield* Pipeline.evaluate(
        Discount.orderPercent(20, "Sale", "sale"),
        withShipping,
      );

      expect((yield* Ledger.gross(discounted)).amount).toBe(6000n);
      expect((yield* Ledger.discounts(discounted)).amount).toBe(1200n);

      const preEligible = yield* Pipeline.evaluate(
        Shipment.freeShipping(money(5000n), { mode: "pre-discount" }),
        discounted,
      );

      expect((yield* Ledger.fees(preEligible)).amount).toBe(0n);
      expect(preEligible.fees.length).toBe(0);

      const postIneligible = yield* Pipeline.evaluate(
        Shipment.freeShipping(money(5000n), "post-discount"),
        discounted,
      );

      expect((yield* Ledger.fees(postIneligible)).amount).toBe(1000n);
      expect(postIneligible.fees.length).toBe(1);

      const postEligible = yield* Pipeline.evaluate(
        Shipment.freeShipping(money(4800n), "post-discount"),
        discounted,
      );

      expect(postEligible.fees.length).toBe(0);
    }),
  );

  it.effect("traces near-miss free shipping thresholds with missing amount", () =>
    Effect.gen(function* () {
      const discounted = yield* Pipeline.evaluate(
        Discount.orderPercent(20, "Sale", "sale"),
        setup(),
      );

      const rule = Shipment.freeShipping(money(5000n), "post-discount");
      const traced = yield* Trace.evaluateWithTrace(rule, discounted);
      const skipped = traced.trace[0];

      if (skipped === undefined || !Schema.is(Trace.Skipped)(skipped)) {
        throw new Error("Expected skipped trace entry");
      }

      expect(skipped._tag).toBe("Skipped");
      expect(skipped.reason).toBe("Minimum spend for free shipping not met");
      expect(skipped.missingAmount?.amount).toBe(200n);
      expect(traced.hints).toEqual(["Add $2.00 more for free shipping"]);
      expect(traced.receipt.fees.length).toBe(1);
    }),
  );
});

describe("shipping-only discounts", () => {
  const rate = Shipment.WeightRate.make({
    id: "weighted",
    name: "Weighted",
    baseFee: money(500n),
    perKilogram: money(500n),
  });

  const setup = () => {
    const initial = Model.PricingState.make({
      currency: USD,
      lines: [line("line-1", 10000n), line("line-2", 5000n)],
      adjustments: [],
      taxLines: [],
      fees: [
        Model.FeeLine.make({
          id: "gift-wrap",
          name: "Gift wrap",
          amount: money(700n),
          isTaxable: false,
          isDiscountable: false,
        }),
      ],
      tips: [],
      rounding: [],
    });

    const shipments = [
      Shipment.Shipment.make({
        id: "ship-a",
        type: "ship",
        lineIds: ["line-1"],
        weight: Mass.kg(1),
        isTaxable: true,
      }),
      Shipment.Shipment.make({
        id: "ship-b",
        type: "ship",
        lineIds: ["line-2"],
        weight: Mass.kg(2),
        isTaxable: true,
      }),
    ];

    return {
      shipments,
      state: Effect.runSync(Shipment.apply(initial, shipments, Shipment.weightCalculator(rate))),
    };
  };

  it.effect("discounts only shipping fees by percentage without touching lines or other fees", () =>
    Effect.gen(function* () {
      const base = setup();
      const beforeTax = yield* Pipeline.evaluate(Tax.rule(usTax), base.state);
      const discounted = yield* Pipeline.evaluate(Shipment.shippingDiscount(10), beforeTax);
      const fees = new Map(Array.map(discounted.fees, (fee) => [fee.id, fee.amount.amount]));

      expect(fees.get("shipping:ship-a")).toBe(900n);
      expect(fees.get("shipping:ship-b")).toBe(1350n);
      expect(fees.get("gift-wrap")).toBe(700n);
      expect(discounted.adjustments.length).toBe(0);
      expect(discounted.lines).toEqual(beforeTax.lines);
      expect(discounted.taxLines).toEqual(beforeTax.taxLines);

      const summaries = yield* Shipment.summarize(discounted, base.shipments);

      expect(summarizeById(summaries, "ship-a").fee.amount).toBe(900n);
      expect(summarizeById(summaries, "ship-a").feeTaxBase.amount).toBe(900n);
      expect(summarizeById(summaries, "ship-b").fee.amount).toBe(1350n);
      expect(summarizeById(summaries, "ship-b").feeTaxBase.amount).toBe(1350n);
    }),
  );

  it.effect("allocates fixed shipping discounts across shipments and caps at shipping fees", () =>
    Effect.gen(function* () {
      const base = setup();

      const fixed = yield* Pipeline.evaluate(
        Shipment.shippingDiscountFixed(money(1000n)),
        base.state,
      );

      const fixedFees = new Map(Array.map(fixed.fees, (fee) => [fee.id, fee.amount.amount]));

      expect(fixedFees.get("shipping:ship-a")).toBe(600n);
      expect(fixedFees.get("shipping:ship-b")).toBe(900n);
      expect(fixedFees.get("gift-wrap")).toBe(700n);

      const capped = yield* Pipeline.evaluate(
        Shipment.shippingDiscountFixed(money(5000n)),
        base.state,
      );

      expect(capped.fees.length).toBe(1);
      expect(capped.fees[0]?.id).toBe("gift-wrap");
      expect(capped.fees[0]?.amount.amount).toBe(700n);
    }),
  );
});

describe("shipping discount property invariants", () => {
  const shippingArb = Arbitrary.schema(
    Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 10000n })),
  );

  const otherFeeArb = Arbitrary.schema(
    Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n })),
  );

  const percentArb = Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  );

  interface RawDiscountCase {
    readonly shipping: bigint;
    readonly other: bigint;
    readonly percent: number;
  }

  const caseArb: Arbitrary.Arbitrary<RawDiscountCase> = Arbitrary.map(
    Arbitrary.all([shippingArb, otherFeeArb, percentArb]),
    ([shipping, other, percent]) => ({ shipping, other, percent }),
  );

  it.effect("never alters line accounting or increases total fees", () =>
    Effect.gen(function* () {
      const result = yield* Arbitrary.checkEffect(
        caseArb,
        (raw) =>
          Effect.gen(function* () {
            const initial = Model.PricingState.make({
              currency: USD,
              lines: [line("line-1", 5000n)],
              adjustments: [],
              taxLines: [],
              fees: [
                Model.FeeLine.make({
                  id: "shipping:ship-1",
                  name: "Shipping",
                  amount: money(raw.shipping),
                  isTaxable: true,
                  isDiscountable: true,
                }),
                Model.FeeLine.make({
                  id: "gift-wrap",
                  name: "Gift wrap",
                  amount: money(raw.other),
                  isTaxable: false,
                  isDiscountable: false,
                }),
              ],
              tips: [],
              rounding: [],
            });

            const discounted = yield* Pipeline.evaluate(
              Shipment.shippingDiscount(raw.percent),
              initial,
            );

            const beforeFees = yield* Ledger.fees(initial);
            const afterFees = yield* Ledger.fees(discounted);

            const shippingFee = Array.findFirst(
              discounted.fees,
              (fee) => fee.id === "shipping:ship-1",
            );

            const otherFee = Array.findFirst(discounted.fees, (fee) => fee.id === "gift-wrap");

            const shippingUnchangedOrReduced = Option.match(shippingFee, {
              onNone: () => true,
              onSome: (fee) => fee.amount.amount <= raw.shipping,
            });

            const otherUnchanged = Option.match(otherFee, {
              onNone: () => false,
              onSome: (fee) => fee.amount.amount === raw.other,
            });

            return (
              Equal.equals(discounted.lines, initial.lines) &&
              Equal.equals(discounted.adjustments, initial.adjustments) &&
              Equal.equals(discounted.taxLines, initial.taxLines) &&
              afterFees.amount <= beforeFees.amount &&
              shippingUnchangedOrReduced &&
              otherUnchanged
            );
          }),
        { runs: 30, seed: "recipt-shipment-discount" },
      );

      expect(result._tag).toBe("Passed");
    }),
  );
});
