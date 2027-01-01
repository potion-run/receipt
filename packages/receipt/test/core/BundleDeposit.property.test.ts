import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Bundle from "../../src/Bundle.ts";
import * as Deposit from "../../src/Deposit.ts";
import * as Discount from "../../src/Discount.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import type { RemainderStrategy } from "../../src/money/Allocate.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import type { CurrencyMismatchError } from "../../src/money/Error.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Rule from "../../src/Rule.ts";
import * as Count from "../../src/units/Count.ts";

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const strategies: ReadonlyArray<RemainderStrategy> = [
  "first",
  "last",
  "largest-remainder",
  "highest-value",
];

const strategyArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: strategies.length - 1 })),
  ),
  (index) => strategies[index] ?? "highest-value",
);

const taxCategories: ReadonlyArray<string> = ["standard", "reduced", "exempt"];

const taxCategoryArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: taxCategories.length - 1 })),
  ),
  (index) => taxCategories[index] ?? "standard",
);

const depositKinds: ReadonlyArray<Deposit.DepositKind> = ["bottle", "container", "eco"];

const depositKindArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: depositKinds.length - 1 })),
  ),
  (index) => depositKinds[index] ?? "bottle",
);

const unitPriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 20000n })),
);

const linePriceArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 100n, maximum: 20000n })),
);

const quantityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 })),
);

interface RawComponent {
  readonly unitPrice: bigint;
  readonly quantity: number;
  readonly taxCategory: string;
}

const rawComponentArb: Arbitrary.Arbitrary<RawComponent> = Arbitrary.map(
  Arbitrary.all([unitPriceArb, quantityArb, taxCategoryArb]),
  ([unitPrice, quantity, taxCategory]) => ({ unitPrice, quantity, taxCategory }),
);

interface BundleCase {
  readonly bundlePrice: bigint;
  readonly components: ReadonlyArray<RawComponent>;
  readonly strategy: RemainderStrategy;
}

const bundleCaseArb: Arbitrary.Arbitrary<BundleCase> = Arbitrary.map(
  Arbitrary.all([
    unitPriceArb,
    Arbitrary.array(rawComponentArb, { minLength: 1, maxLength: 4 }),
    strategyArb,
  ]),
  ([bundlePrice, components, strategy]) => ({ bundlePrice, components, strategy }),
);

const makeLine = (
  id: string,
  unitPrice: bigint,
  quantity: number,
  taxCategory: string,
): Model.LineItem =>
  Model.LineItem.make({
    id,
    name: id,
    quantity: Count.each(quantity),
    unitPrice: money(unitPrice),
    modifiers: [],
    taxCategory,
  });

const expandCase = (
  raw: BundleCase,
): Effect.Effect<ReadonlyArray<Model.LineItem>, Bundle.BundleError> =>
  Effect.gen(function* () {
    const bundle = Bundle.BundleItem.make({
      id: "combo",
      name: "Combo",
      price: money(raw.bundlePrice),
      components: Array.map(raw.components, (component, index) =>
        Bundle.BundleComponent.make({
          line: makeLine(
            `component-${index + 1}`,
            component.unitPrice,
            component.quantity,
            component.taxCategory,
          ),
        }),
      ),
    });

    return yield* Bundle.expandBundle(bundle, raw.strategy);
  });

const sumLineGrosses = (
  lines: ReadonlyArray<Model.LineItem>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const zero = money(0n);
    const grosses = yield* Effect.forEach(lines, Ledger.lineGross, { concurrency: 1 });

    return yield* Effect.reduce(
      grosses,
      () => zero,
      (total, gross) => Money.add(total, gross),
    );
  });

interface DepositCase {
  readonly linePrice: bigint;
  readonly quantity: number;
  readonly depositAmount: bigint;
  readonly kind: Deposit.DepositKind;
  readonly isTaxable: boolean;
  readonly percent: number;
  readonly fixed: bigint;
}

const percentArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
);

const fixedArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 500n })),
);

const booleanArb = Arbitrary.schema(Schema.Boolean);

const depositCaseArb: Arbitrary.Arbitrary<DepositCase> = Arbitrary.map(
  Arbitrary.all([
    linePriceArb,
    quantityArb,
    unitPriceArb,
    depositKindArb,
    booleanArb,
    percentArb,
    fixedArb,
  ]),
  ([linePrice, quantity, depositAmount, kind, isTaxable, percent, fixed]) => ({
    linePrice,
    quantity,
    depositAmount,
    kind,
    isTaxable,
    percent,
    fixed,
  }),
);

const makeState = (line: Model.LineItem): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [line],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

describe("bundle allocation property invariants", () => {
  it.effect.prop(
    "sums expanded component prices to the fixed bundle price",
    { raw: bundleCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const expanded = yield* expandCase(raw);
        const total = yield* sumLineGrosses(expanded);

        const taxCategoriesPreserved = Array.every(
          expanded,
          (line, index) => line.taxCategory === raw.components[index]?.taxCategory,
        );

        const allSingleBasis = Array.every(
          expanded,
          (line) => line.quantity.value.numerator === 1n && line.quantity.value.denominator === 1n,
        );

        return (
          expanded.length === raw.components.length &&
          Money.equal(total, money(raw.bundlePrice)) &&
          taxCategoriesPreserved &&
          allSingleBasis
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-bundle-deposit" } },
  );
});

describe("bundle component modifier guards", () => {
  it.effect("rejects components whose modifiers exceed their allocated share", () =>
    Effect.gen(function* () {
      const modifier = Model.Modifier.make({
        id: "mod-1",
        name: "Extra",
        unitPrice: money(600n),
        quantity: Count.each(1),
      });

      const componentLine = Model.LineItem.make({
        id: "component-1",
        name: "Component",
        quantity: Count.each(1),
        unitPrice: money(1000n),
        modifiers: [modifier],
      });

      const bundle = Bundle.BundleItem.make({
        id: "bundle-1",
        name: "Bundle",
        price: money(500n),
        components: [Bundle.BundleComponent.make({ line: componentLine })],
      });

      const error = yield* Bundle.expandBundle(bundle).pipe(Effect.flip);

      expect(Predicate.isTagged(error, "InvalidPricingStateError")).toBe(true);
      expect(
        Predicate.isTagged(error, "InvalidPricingStateError") && error.field === "components",
      ).toBe(true);
    }),
  );

  it.effect("keeps non-negative unit prices when component modifiers fit their share", () =>
    Effect.gen(function* () {
      const modifier = Model.Modifier.make({
        id: "mod-1",
        name: "Extra",
        unitPrice: money(100n),
        quantity: Count.each(1),
      });

      const componentLine = Model.LineItem.make({
        id: "component-1",
        name: "Component",
        quantity: Count.each(1),
        unitPrice: money(1000n),
        modifiers: [modifier],
      });

      const bundle = Bundle.BundleItem.make({
        id: "bundle-1",
        name: "Bundle",
        price: money(500n),
        components: [Bundle.BundleComponent.make({ line: componentLine })],
      });

      const expanded = yield* Bundle.expandBundle(bundle);

      expect(expanded.length).toBe(1);
      expect(expanded[0]?.unitPrice.amount).toBe(400n);
    }),
  );
});

describe("deposit property invariants", () => {
  it.effect.prop(
    "never reduces deposits with percentage or fixed order discounts",
    { raw: depositCaseArb },
    ({ raw }) =>
      Effect.gen(function* () {
        const line = makeLine("line-1", raw.linePrice, raw.quantity, "standard");

        const spec = Deposit.DepositSpec.make({
          id: "deposit-1",
          name: "Bottle deposit",
          kind: raw.kind,
          amount: money(raw.depositAmount),
          isTaxable: raw.isTaxable,
        });

        const withDeposits = yield* Deposit.apply(spec)(makeState(line));
        const beforeFees = yield* Ledger.fees(withDeposits);

        const discounted = yield* Pipeline.evaluate(
          Rule.sequence([
            Discount.percent(raw.percent, "Percent discount", "discount-percent"),
            Discount.fixed(money(raw.fixed), "Fixed discount", "discount-fixed"),
          ]),
          withDeposits,
        );

        const afterFees = yield* Ledger.fees(discounted);

        const allNonDiscountable = Array.every(
          discounted.fees,
          (fee) => fee.isDiscountable === false,
        );

        const feesUnchanged =
          discounted.fees.length === withDeposits.fees.length &&
          Array.every(discounted.fees, (fee, index) => {
            const original = withDeposits.fees[index];

            return (
              original !== undefined &&
              fee.id === original.id &&
              Money.equal(fee.amount, original.amount) &&
              fee.isTaxable === original.isTaxable &&
              fee.isDiscountable === original.isDiscountable
            );
          });

        const discountApplied = discounted.adjustments.length === 2;

        return (
          discounted.fees.length > 0 &&
          Money.isPositive(beforeFees) &&
          Money.equal(beforeFees, afterFees) &&
          allNonDiscountable &&
          feesUnchanged &&
          discountApplied
        );
      }),
    { arbitrary: { runs: 40, seed: "recipt-bundle-deposit" } },
  );

  it.effect("applies non-discountable per-unit deposits with configurable taxability", () =>
    Effect.gen(function* () {
      const line = makeLine("line-1", 1000n, 3, "standard");

      const spec = Deposit.DepositSpec.make({
        id: "eco-1",
        name: "Eco fee",
        kind: "eco",
        amount: money(25n),
        isTaxable: true,
      });

      const result = yield* Deposit.apply(spec)(makeState(line));

      expect(result.fees.length).toBe(1);
      expect(result.fees[0]?.amount.amount).toBe(75n);
      expect(result.fees[0]?.isTaxable).toBe(true);
      expect(result.fees[0]?.isDiscountable).toBe(false);
      expect((yield* Ledger.fees(result)).amount).toBe(75n);
    }),
  );

  it.effect("credits refundable deposits on return and leaves non-refundable deposits", () =>
    Effect.gen(function* () {
      const line = makeLine("line-1", 1000n, 2, "standard");

      const refundable = Deposit.DepositSpec.make({
        id: "bottle-1",
        name: "Bottle deposit",
        kind: "bottle",
        amount: money(100n),
        refundable: true,
      });

      const nonRefundable = Deposit.DepositSpec.make({
        id: "container-1",
        name: "Container fee",
        kind: "container",
        amount: money(50n),
        refundable: false,
      });

      const withDeposits = yield* Rule.sequence(
        Deposit.apply(refundable),
        Deposit.apply(nonRefundable),
      )(makeState(line));

      const afterReturn = yield* Deposit.refund(refundable)(withDeposits);

      const skippedReturn = yield* Deposit.refund(nonRefundable)(withDeposits);

      expect((yield* Ledger.fees(withDeposits)).amount).toBe(300n);
      expect((yield* Ledger.fees(afterReturn)).amount).toBe(100n);
      expect(Equal.equals(skippedReturn, withDeposits)).toBe(true);
    }),
  );
});
