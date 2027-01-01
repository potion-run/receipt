import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Discount from "../../src/Discount.ts";
import * as Fee from "../../src/Fee.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Rule from "../../src/Rule.ts";
import * as Spec from "../../src/Spec.ts";
import * as Count from "../../src/units/Count.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const makeLine = (id: string, sku: string, quantity: number, unitPrice: bigint): Model.LineItem =>
  Model.LineItem.make({
    id,
    sku,
    name: id,
    quantity: Count.each(quantity),
    unitPrice: makeMoney(unitPrice),
    modifiers: [],
  });

const makeState = (): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [makeLine("line-1", "COFFEE", 2, 300n), makeLine("line-2", "TEA", 1, 400n)],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const roundTripJson = <A>(schema: Schema.Codec<A, string, never, never>, value: A): A => {
  const json = Effect.runSync(Schema.encodeEffect(schema)(value));

  expect(json.length).toBeGreaterThan(0);

  return Effect.runSync(Schema.decodeEffect(schema)(json));
};

const expectSpecMatchesCode = <E>(
  spec: Spec.RuleSpec,
  code: Rule.PricingRule<never, E, never>,
  state: Model.PricingState = makeState(),
): void => {
  const fromSpec = Effect.runSync(Rule.fromSpec(spec)(state));
  const fromCode = Effect.runSync(code(state));

  expect(Equal.equals(fromSpec, fromCode)).toBe(true);
  expect(
    Equal.equals(Effect.runSync(Ledger.totals(fromSpec)), Effect.runSync(Ledger.totals(fromCode))),
  ).toBe(true);
};

const RuleJson = Schema.fromJsonString(Spec.RuleSpec);

describe("serializable rule specs", () => {
  it("decodes percent discount specs from JSON and executes identically to code rules", () => {
    const spec = Spec.DiscountPercentSpec.make({
      id: "sale",
      label: "Sale",
      percent: 10,
    });

    const decoded = roundTripJson(RuleJson, spec);

    expectSpecMatchesCode(decoded, Discount.orderPercent(10, "Sale", "sale"));
  });

  it("executes line percent specs identically to code rules", () => {
    const spec = Spec.DiscountPercentSpec.make({
      id: "quarter",
      label: "Quarter",
      percent: 25,
      lineId: "line-1",
    });

    const decoded = roundTripJson(RuleJson, spec);

    expectSpecMatchesCode(decoded, Discount.linePercent(25, "line-1", "Quarter", "quarter"));
  });

  it.effect("executes fixed amount specs with pro-rata allocation identically to code rules", () =>
    Effect.gen(function* () {
      const spec = Spec.DiscountFixedSpec.make({
        id: "coupon",
        label: "Coupon",
        amount: "1.01",
        allocate: true,
      });

      const decoded = roundTripJson(RuleJson, spec);

      expectSpecMatchesCode(
        decoded,
        Discount.proRata(Discount.fixed(makeMoney(101n), "Coupon", "coupon")),
      );

      const result = yield* Rule.fromSpec(decoded)(makeState());

      expect(result.adjustments.length).toBe(2);
      expect(result.adjustments[0].lineId).toBe("line-1");
      expect(result.adjustments[1].lineId).toBe("line-2");
      expect((yield* Ledger.discounts(result)).amount).toBe(101n);
    }),
  );

  it("executes fixed-price override specs identically to code rules", () => {
    const spec = Spec.DiscountFixedPriceSpec.make({
      id: "fp",
      label: "Fixed price",
      price: "2.00",
      lineId: "line-1",
    });

    const decoded = roundTripJson(RuleJson, spec);

    expectSpecMatchesCode(
      decoded,
      Discount.fixedPrice(makeMoney(200n), "line-1", "Fixed price", "fp"),
    );
  });

  it("executes Buy X Get Y specs identically to code rules", () => {
    const spec = Spec.DiscountBuyXGetYSpec.make({
      id: "b2g1",
      label: "B2G1",
      buyQuantity: 2,
      getQuantity: 1,
      sku: "COFFEE",
    });

    const decoded = roundTripJson(RuleJson, spec);

    expectSpecMatchesCode(decoded, Discount.buyXGetY(2, 1, "B2G1", "b2g1", "COFFEE"));
  });

  it("executes tiered volume specs identically to code rules", () => {
    const spec = Spec.DiscountTieredVolumeSpec.make({
      id: "vol",
      label: "Volume",
      tiers: [
        { minimumQuantity: 2, percent: 10 },
        { minimumQuantity: 5, percent: 20 },
      ],
    });

    const decoded = roundTripJson(RuleJson, spec);

    expectSpecMatchesCode(
      decoded,
      Discount.tieredVolume(
        [
          { minimumQuantity: 2, percent: 10 },
          { minimumQuantity: 5, percent: 20 },
        ],
        "Volume",
        "vol",
      ),
    );
  });

  it.effect("executes fee specs identically to code rules and preserves fee flags", () =>
    Effect.gen(function* () {
      const fixedSpec = Spec.FeeFixedSpec.make({
        id: "fee-1",
        name: "Service fee",
        amount: "2.50",
        isTaxable: true,
        isDiscountable: false,
      });

      const percentSpec = Spec.FeePercentSpec.make({
        id: "fee-2",
        name: "Gratuity",
        percent: 15,
        isTaxable: false,
        isDiscountable: true,
      });

      const fixedDecoded = roundTripJson(RuleJson, fixedSpec);
      const percentDecoded = roundTripJson(RuleJson, percentSpec);

      expectSpecMatchesCode(
        fixedDecoded,
        Fee.fixed(makeMoney(250n), "Service fee", true, false, "fee-1"),
      );
      expectSpecMatchesCode(percentDecoded, Fee.percent(15, "Gratuity", false, true, "fee-2"));

      const result = yield* Rule.fromSpec(percentDecoded)(makeState());

      expect(result.fees[0].isTaxable).toBe(false);
      expect(result.fees[0].isDiscountable).toBe(true);
    }),
  );

  it.effect("gates specs with condition specs", () =>
    Effect.gen(function* () {
      const spec = Spec.DiscountPercentSpec.make({
        id: "large-order",
        label: "Large order",
        percent: 10,
        condition: Spec.MinSubtotalConditionSpec.make({
          minimumAmount: "20.00",
        }),
      });

      const decoded = roundTripJson(RuleJson, spec);
      const smallState = makeState();
      const skipped = yield* Rule.fromSpec(decoded)(smallState);

      expect(Equal.equals(skipped, smallState)).toBe(true);

      const largeState = Model.PricingState.make({
        currency: USD,
        lines: [makeLine("line-1", "COFFEE", 1, 3000n)],
        adjustments: [],
        taxLines: [],
        fees: [],
        tips: [],
        rounding: [],
      });

      const applied = yield* Rule.fromSpec(decoded)(largeState);

      expect(applied.adjustments.length).toBe(1);
      expect(applied.adjustments[0].amount.amount).toBe(300n);
    }),
  );

  it.effect("supports always, sku, tax-category, line-id, and min-quantity conditions", () =>
    Effect.gen(function* () {
      const state = Model.PricingState.make({
        currency: USD,
        lines: [
          Model.LineItem.make({
            id: "line-1",
            sku: "COFFEE",
            name: "Coffee",
            quantity: Count.each(3),
            unitPrice: makeMoney(300n),
            modifiers: [],
            taxCategory: "food",
          }),
        ],
        adjustments: [],
        taxLines: [],
        fees: [],
        tips: [],
        rounding: [],
      });

      const conditions: ReadonlyArray<Spec.ConditionSpec> = [
        Spec.AlwaysConditionSpec.make({}),
        Spec.SkuConditionSpec.make({ sku: "COFFEE" }),
        Spec.TaxCategoryConditionSpec.make({ taxCategory: "food" }),
        Spec.LineIdConditionSpec.make({ lineId: "line-1" }),
        Spec.MinQuantityConditionSpec.make({ minimumQuantity: 3, sku: "COFFEE" }),
      ];

      for (const condition of conditions) {
        const decoded = roundTripJson(Schema.fromJsonString(Spec.ConditionSpec), condition);
        const matches = yield* Spec.conditionMatches(decoded, state);

        expect(matches).toBe(true);
      }

      const missed = Spec.MinQuantityConditionSpec.make({ minimumQuantity: 4 });
      const missedMatches = yield* Spec.conditionMatches(missed, state);

      expect(missedMatches).toBe(false);
    }),
  );

  it("rejects invalid specs during Schema decoding", () => {
    const invalidPercent = Effect.runSyncExit(
      Schema.decodeEffect(Schema.fromJsonString(Spec.DiscountSpec))(
        '{"_tag":"discount-percent","id":"bad","label":"Bad","percent":-5}',
      ),
    );

    const invalidAmount = Effect.runSyncExit(
      Schema.decodeEffect(Schema.fromJsonString(Spec.FeeSpec))(
        '{"_tag":"fee-fixed","id":"bad-fee","name":"Bad fee","amount":"not-money","isTaxable":false,"isDiscountable":false}',
      ),
    );

    expect(Predicate.isTagged(invalidPercent, "Failure")).toBe(true);
    expect(Predicate.isTagged(invalidAmount, "Failure")).toBe(true);
  });
});
