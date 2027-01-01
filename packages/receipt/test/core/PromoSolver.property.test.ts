import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Discount from "../../src/Discount.ts";
import * as Ledger from "../../src/Ledger.ts";
import * as Model from "../../src/Model.ts";
import { USD } from "../../src/money/currencies/USD.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import type { CurrencyMismatchError } from "../../src/money/Error.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as PromoSolver from "../../src/PromoSolver.ts";
import * as Trace from "../../src/Trace.ts";
import * as Count from "../../src/units/Count.ts";

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const makeLine = (id: string, unitPrice: bigint, quantity = 1): Model.LineItem =>
  Model.LineItem.make({
    id,
    name: id,
    quantity: Count.each(quantity),
    unitPrice: money(unitPrice),
    modifiers: [],
  });

const makeState = (): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [makeLine("line-1", 5000n, 2), makeLine("line-2", 2500n)],
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const promotionClasses: ReadonlyArray<PromoSolver.PromotionClass> = [
  "product",
  "order",
  "shipping",
];

interface RawCandidate {
  readonly promotionClassIndex: number;
  readonly allowProduct: boolean;
  readonly allowOrder: boolean;
  readonly allowShipping: boolean;
  readonly priority: number;
  readonly exclusiveGroupIndex: number;
  readonly discountKindIndex: number;
  readonly amount: bigint;
  readonly percent: number;
  readonly budgetPresent: boolean;
  readonly budgetAmount: bigint;
}

const promotionClassIndexArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
);

const booleanArb = Arbitrary.schema(Schema.Boolean);

const priorityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 4 })),
);

const exclusiveGroupIndexArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
);

const discountKindIndexArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
);

const amountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 6000n })),
);

const percentArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 })),
);

const budgetAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n })),
);

const rawCandidateArb: Arbitrary.Arbitrary<RawCandidate> = Arbitrary.map(
  Arbitrary.all([
    promotionClassIndexArb,
    booleanArb,
    booleanArb,
    booleanArb,
    priorityArb,
    exclusiveGroupIndexArb,
    discountKindIndexArb,
    amountArb,
    percentArb,
    booleanArb,
    budgetAmountArb,
  ]),
  ([
    promotionClassIndex,
    allowProduct,
    allowOrder,
    allowShipping,
    priority,
    exclusiveGroupIndex,
    discountKindIndex,
    amount,
    percent,
    budgetPresent,
    budgetAmount,
  ]) => ({
    promotionClassIndex,
    allowProduct,
    allowOrder,
    allowShipping,
    priority,
    exclusiveGroupIndex,
    discountKindIndex,
    amount,
    percent,
    budgetPresent,
    budgetAmount,
  }),
);

const rawCandidatesArb = Arbitrary.array(rawCandidateArb, { minLength: 1, maxLength: 6 });

const buildCandidates = (
  raws: ReadonlyArray<RawCandidate>,
): ReadonlyArray<PromoSolver.PromotionCandidate> =>
  Array.map(raws, (raw, index) => {
    const id = `promo-${index}`;
    const label = `Promo ${index}`;
    const promotionClass = promotionClasses[raw.promotionClassIndex] ?? "product";

    const combinesWith = PromoSolver.CombinesWith.make({
      product: raw.allowProduct,
      order: raw.allowOrder,
      shipping: raw.allowShipping,
    });

    const rule =
      raw.discountKindIndex === 0
        ? Discount.fixed(money(raw.amount), label, id)
        : Discount.orderPercent(raw.percent, label, id);

    const exclusiveGroup =
      raw.exclusiveGroupIndex < 3 ? `group-${raw.exclusiveGroupIndex}` : undefined;

    const budgetRemaining = raw.budgetPresent ? money(raw.budgetAmount) : undefined;

    if (exclusiveGroup === undefined) {
      if (budgetRemaining === undefined) {
        return { id, label, promotionClass, combinesWith, rule, priority: raw.priority };
      }

      return {
        id,
        label,
        promotionClass,
        combinesWith,
        rule,
        priority: raw.priority,
        budgetRemaining,
      };
    }

    if (budgetRemaining === undefined) {
      return {
        id,
        label,
        promotionClass,
        combinesWith,
        rule,
        priority: raw.priority,
        exclusiveGroup,
      };
    }

    return {
      id,
      label,
      promotionClass,
      combinesWith,
      rule,
      priority: raw.priority,
      exclusiveGroup,
      budgetRemaining,
    };
  });

const isExhaustedCandidate = (candidate: PromoSolver.PromotionCandidate): boolean =>
  candidate.budgetRemaining !== undefined && !Money.isPositive(candidate.budgetRemaining);

const pairwiseCompatible = (candidates: ReadonlyArray<PromoSolver.PromotionCandidate>): boolean =>
  Array.every(candidates, (left, leftIndex) =>
    Array.every(
      candidates,
      (right, rightIndex) => leftIndex === rightIndex || PromoSolver.canCombine(left, right),
    ),
  );

const sameResult = (
  left: PromoSolver.PromoSolveResult,
  right: PromoSolver.PromoSolveResult,
): boolean =>
  Equal.equals(left.state, right.state) &&
  Equal.equals(left.appliedIds, right.appliedIds) &&
  Equal.equals(left.rejectedIds, right.rejectedIds) &&
  Equal.equals(left.trace, right.trace);

const subsetTotal = (
  selectedIndices: ReadonlyArray<number>,
  effectiveDiscounts: ReadonlyArray<Money.Money<string>>,
  initialTotal: Money.Money<string>,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> =>
  Effect.gen(function* () {
    const discountSum = yield* Effect.reduce(
      selectedIndices,
      () => money(0n),
      (total, index) => {
        const amount = effectiveDiscounts[index];

        return amount === undefined ? Effect.succeed(total) : Money.add(total, amount);
      },
    );

    return yield* Money.subtract(initialTotal, discountSum);
  });

const allValidSubsetsWithin = (
  candidates: ReadonlyArray<PromoSolver.PromotionCandidate>,
  effectiveDiscounts: ReadonlyArray<Money.Money<string>>,
  initialTotal: Money.Money<string>,
  winnerTotal: Money.Money<string>,
): Effect.Effect<boolean, CurrencyMismatchError> => {
  const indices = Array.makeBy(candidates.length, (index) => index);
  const masks = Array.makeBy(1 << candidates.length, (mask) => mask);

  return Effect.reduce(
    masks,
    () => true,
    (stillValid, mask) =>
      Effect.gen(function* () {
        if (!stillValid) {
          return false;
        }

        const selectedIndices = Array.filter(indices, (index) => (mask & (1 << index)) !== 0);

        const selected = Array.flatMap(selectedIndices, (index) => {
          const candidate = candidates[index];

          return candidate === undefined ? [] : [candidate];
        });

        if (selected.length !== selectedIndices.length) {
          return false;
        }

        if (Array.some(selected, isExhaustedCandidate)) {
          return true;
        }

        if (!pairwiseCompatible(selected)) {
          return true;
        }

        const total = yield* subsetTotal(selectedIndices, effectiveDiscounts, initialTotal);

        return yield* Money.lessThanOrEqual(winnerTotal, total);
      }),
  );
};

const appliedDiscountFor = (
  state: Model.PricingState,
  candidateId: string,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError> => {
  const adjustments = Array.filter(
    state.adjustments,
    (adjustment) => adjustment.id === candidateId,
  );

  return Effect.reduce(
    adjustments,
    () => money(0n),
    (total, adjustment) => Money.add(total, adjustment.amount),
  );
};

describe("PromoSolver property invariants", () => {
  it.effect.prop(
    "satisfies compatibility, exhaustive optimality, permutation invariance, and budget caps",
    { raws: rawCandidatesArb },
    ({ raws }) =>
      Effect.gen(function* () {
        const state = makeState();
        const candidates = buildCandidates(raws);
        const result = yield* PromoSolver.solve(state, candidates);
        const resultTotal = yield* Ledger.grandTotal(result.state);
        const initialTotal = yield* Ledger.grandTotal(state);

        const appliedCandidates = Array.flatMap(result.appliedIds, (id) => {
          const found = Array.findFirst(candidates, (candidate) => candidate.id === id);

          return Option.isSome(found) ? [found.value] : [];
        });

        const pairwiseOk = pairwiseCompatible(appliedCandidates);

        const rawDiscounts = yield* Effect.forEach(
          candidates,
          (candidate) =>
            Effect.gen(function* () {
              const evaluated = yield* candidate.rule(state);

              return yield* Ledger.discounts(evaluated);
            }),
          { concurrency: 1 },
        );

        const effectiveDiscounts = yield* Effect.forEach(
          candidates,
          (candidate, index) =>
            Effect.gen(function* () {
              const rawDiscount = rawDiscounts[index];

              if (rawDiscount === undefined) {
                return money(0n);
              }

              if (candidate.budgetRemaining === undefined) {
                return rawDiscount;
              }

              if (!Money.isPositive(candidate.budgetRemaining)) {
                return money(0n);
              }

              const exceeds = yield* Money.greaterThan(rawDiscount, candidate.budgetRemaining);

              return exceeds ? candidate.budgetRemaining : rawDiscount;
            }),
          { concurrency: 1 },
        );

        const exhaustiveOk = yield* allValidSubsetsWithin(
          candidates,
          effectiveDiscounts,
          initialTotal,
          resultTotal,
        );

        const eligible = Array.filter(candidates, (candidate) => !isExhaustedCandidate(candidate));

        const singleComparisons = yield* Effect.forEach(
          eligible,
          (candidate) =>
            Effect.gen(function* () {
              const singleResult = yield* PromoSolver.solve(state, [candidate]);
              const singleTotal = yield* Ledger.grandTotal(singleResult.state);

              return yield* Money.lessThanOrEqual(resultTotal, singleTotal);
            }),
          { concurrency: 1 },
        );

        const singlesOk = Array.every(singleComparisons, (value) => value);

        const budgetComparisons = yield* Effect.forEach(
          candidates,
          (candidate) =>
            Effect.gen(function* () {
              if (candidate.budgetRemaining === undefined) {
                return true;
              }

              if (!Array.some(result.appliedIds, (id) => id === candidate.id)) {
                return true;
              }

              const appliedDiscount = yield* appliedDiscountFor(result.state, candidate.id);

              return yield* Money.lessThanOrEqual(appliedDiscount, candidate.budgetRemaining);
            }),
          { concurrency: 1 },
        );

        const appliedDiscountsOk = Array.every(budgetComparisons, (value) => value);

        const reversedResult = yield* PromoSolver.solve(state, Array.reverse(candidates));
        const first = candidates[0];

        const rotated =
          candidates.length > 1 && first !== undefined
            ? Array.appendAll(candidates.slice(1), [first])
            : candidates;

        const rotatedResult = yield* PromoSolver.solve(state, rotated);

        const permutationOk =
          sameResult(result, reversedResult) && sameResult(result, rotatedResult);

        return pairwiseOk && exhaustiveOk && singlesOk && appliedDiscountsOk && permutationOk;
      }),
    { arbitrary: { runs: 30, seed: "recipt-core-promo-solver" } },
  );
});

describe("PromoSolver rules", () => {
  it.effect(
    "caps budgeted discounts, skips exhausted budgets with trace, and composes as a rule",
    () =>
      Effect.gen(function* () {
        const state = makeState();

        const candidates: ReadonlyArray<PromoSolver.PromotionCandidate> = [
          {
            id: "product-1",
            label: "Product promo",
            promotionClass: "product",
            combinesWith: PromoSolver.CombinesWith.make({
              product: true,
              order: true,
              shipping: true,
            }),
            rule: Discount.fixed(money(1000n), "Product promo", "product-1"),
            priority: 1,
          },
          {
            id: "order-1",
            label: "Order promo",
            promotionClass: "order",
            combinesWith: PromoSolver.CombinesWith.make({
              product: true,
              order: true,
              shipping: true,
            }),
            rule: Discount.fixed(money(3000n), "Order promo", "order-1"),
            budgetRemaining: money(1500n),
          },
          {
            id: "exhausted",
            label: "Exhausted promo",
            promotionClass: "shipping",
            combinesWith: PromoSolver.CombinesWith.make({
              product: true,
              order: true,
              shipping: true,
            }),
            rule: Discount.fixed(money(500n), "Exhausted promo", "exhausted"),
            budgetRemaining: money(0n),
          },
        ];

        const result = yield* PromoSolver.solve(state, candidates);
        const discounts = yield* Ledger.discounts(result.state);

        expect(result.appliedIds).toEqual(["product-1", "order-1"]);
        expect(result.rejectedIds).toEqual(["exhausted"]);
        expect(discounts.amount).toBe(2500n);
        expect((yield* appliedDiscountFor(result.state, "order-1")).amount).toBe(1500n);

        const skipped = Array.findFirst(result.trace, (entry) => entry.ruleId === "exhausted");

        expect(Option.isSome(skipped) && Schema.is(Trace.Skipped)(skipped.value)).toBe(true);

        const evaluated = yield* Pipeline.evaluate(PromoSolver.rule(candidates), state);

        expect(Equal.equals(evaluated, result.state)).toBe(true);

        const traced = yield* Trace.evaluateWithTrace(PromoSolver.rule(candidates), state);

        expect(traced.entries.length).toBe(result.trace.length);
        expect(traced.receipt.totals.grandTotal.amount).toBe(10000n);
      }),
  );

  it.effect("respects maxStackDepth, maxCandidates guards, and exclusive groups", () =>
    Effect.gen(function* () {
      const state = makeState();

      const candidates: ReadonlyArray<PromoSolver.PromotionCandidate> = [
        {
          id: "a",
          label: "Promo A",
          promotionClass: "product",
          combinesWith: PromoSolver.CombinesWith.make({
            product: true,
            order: true,
            shipping: true,
          }),
          rule: Discount.fixed(money(1000n), "Promo A", "a"),
          priority: 1,
        },
        {
          id: "b",
          label: "Promo B",
          promotionClass: "order",
          combinesWith: PromoSolver.CombinesWith.make({
            product: true,
            order: true,
            shipping: true,
          }),
          rule: Discount.fixed(money(2000n), "Promo B", "b"),
          priority: 2,
        },
      ];

      const bounded = yield* PromoSolver.solve(state, candidates, { maxStackDepth: 1 });

      expect(bounded.appliedIds).toEqual(["b"]);

      const failure = yield* PromoSolver.solve(state, candidates, { maxCandidates: 1 }).pipe(
        Effect.flip,
      );

      expect(failure._tag).toBe("InvalidPricingStateError");

      const exclusiveCandidates: ReadonlyArray<PromoSolver.PromotionCandidate> = [
        {
          ...candidates[0],
          id: "left",
          exclusiveGroup: "g",
        },
        {
          ...candidates[1],
          id: "right",
          exclusiveGroup: "g",
        },
      ];

      const first = exclusiveCandidates[0];
      const second = exclusiveCandidates[1];

      expect(
        first !== undefined && second !== undefined && PromoSolver.canCombine(first, second),
      ).toBe(false);

      const exclusiveResult = yield* PromoSolver.solve(state, exclusiveCandidates);

      expect(exclusiveResult.appliedIds).toEqual(["right"]);
    }),
  );
});
