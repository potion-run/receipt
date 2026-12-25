import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import * as Discount from "../../src/Discount.ts";
import * as Exchange from "../../src/Exchange.ts";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary is the pinned property-testing API
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as Refund from "../../src/Refund.ts";
import * as Rule from "../../src/Rule.ts";
import * as Tax from "../../src/Tax.ts";
import * as Count from "../../src/units/Count.ts";

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const makeLine = (id: string, unitPrice: bigint): Model.LineItem =>
  Model.LineItem.make({
    id,
    name: id,
    quantity: Count.each(1),
    unitPrice: money(unitPrice),
    modifiers: [],
  });

const makeState = (lines: ReadonlyArray<Model.LineItem>): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines,
    adjustments: [],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const roundTrip = <A, E>(schema: Schema.Codec<A, E, never, never>, value: A): A => {
  const encoded = Effect.runSync(Schema.encodeEffect(schema)(value));
  const decoded = Effect.runSync(Schema.decodeEffect(schema)(encoded));

  return decoded;
};

const runProperty = <A, E>(
  arbitrary: Arbitrary.Arbitrary<A>,
  property: (value: A) => boolean | Effect.Effect<boolean, E>,
): void => {
  const result = Effect.runSync(
    Arbitrary.checkEffect(arbitrary, property, {
      runs: 40,
      seed: "recipt-exchange",
    }),
  );

  expect(result._tag).toBe("Passed");
};

interface ExchangeCase {
  readonly returnedCredit: bigint;
  readonly replacementTotal: bigint;
  readonly feeKind: number;
  readonly fixedFee: bigint;
  readonly percentFee: number;
  readonly isTaxable: boolean;
  readonly issueStoreCredit: boolean;
  readonly taxPercent: number;
}

const nonNegativeAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 20000n })),
);

const feeAmountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 0n, maximum: 5000n })),
);

const feeKindArb = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })));

const percentArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 50 })),
);

const booleanArb = Arbitrary.schema(Schema.Boolean);

const taxPercentArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 })),
);

const exchangeCaseArb: Arbitrary.Arbitrary<ExchangeCase> = Arbitrary.map(
  Arbitrary.all([
    nonNegativeAmountArb,
    nonNegativeAmountArb,
    feeKindArb,
    feeAmountArb,
    percentArb,
    booleanArb,
    booleanArb,
    taxPercentArb,
  ]),
  ([
    returnedCredit,
    replacementTotal,
    feeKind,
    fixedFee,
    percentFee,
    isTaxable,
    issueStoreCredit,
    taxPercent,
  ]) => ({
    returnedCredit,
    replacementTotal,
    feeKind,
    fixedFee,
    percentFee,
    isTaxable,
    issueStoreCredit,
    taxPercent,
  }),
);

const feeFor = (raw: ExchangeCase): Option.Option<Exchange.RestockingFee> => {
  if (raw.feeKind === 0) {
    return Option.none();
  }

  if (raw.feeKind === 1) {
    return Option.some(Exchange.fixed(money(raw.fixedFee), raw.isTaxable));
  }

  return Option.some(Exchange.percent(raw.percentFee, raw.isTaxable));
};

describe("exchange property invariants", () => {
  it("keeps net settlement sides mutually exclusive and balanced with restocking fees", () => {
    runProperty(exchangeCaseArb, (raw) =>
      Effect.gen(function* () {
        const result = yield* Exchange.evaluateExchange({
          returnedCredit: money(raw.returnedCredit),
          replacementTotal: money(raw.replacementTotal),
          restockingFee: Option.getOrUndefined(feeFor(raw)),
          taxPercent: raw.taxPercent,
          issueStoreCredit: raw.issueStoreCredit,
        });

        const netCredit = yield* Money.subtract(result.returnedCredit, result.restockingFee);
        const left = yield* Money.subtract(result.replacementTotal, netCredit);
        const right = yield* Money.subtract(result.netBalanceDue, result.netRefundDue);

        const mutuallyExclusive =
          Money.isZero(result.netBalanceDue) || Money.isZero(result.netRefundDue);

        const storeCreditValid =
          raw.issueStoreCredit === true
            ? Money.equal(result.storeCreditIssued, result.netRefundDue)
            : Money.isZero(result.storeCreditIssued);

        return mutuallyExclusive && Money.equal(left, right) && storeCreditValid;
      }),
    );
  });
});

describe("restocking fee schemas and behavior", () => {
  it("round-trips fixed and percent restocking fees through Schema", () => {
    const fixedFee = Exchange.fixed(money(250n), true);
    const percentFee = Exchange.percent(15, false);
    const decodedFixed = roundTrip(Exchange.RestockingFee, fixedFee);
    const decodedPercent = roundTrip(Exchange.RestockingFee, percentFee);

    expect(Predicate.isTagged(decodedFixed, "fixed")).toBe(true);
    expect(decodedFixed.isTaxable).toBe(true);
    expect(Predicate.isTagged(decodedPercent, "percent")).toBe(true);
    expect(decodedPercent).toEqual(
      Exchange.PercentRestockingFee.make({ percent: 15, isTaxable: false }),
    );
  });

  it("applies tax to taxable restocking fees and preserves it through the result schema", () => {
    const taxFree = Effect.runSync(
      Exchange.evaluateExchange(money(1000n), money(1000n), Exchange.percent(10, false), {
        taxPercent: 10,
      }),
    );

    const taxable = Effect.runSync(
      Exchange.evaluateExchange(money(1000n), money(1000n), Exchange.percent(10, true), {
        taxPercent: 10,
      }),
    );

    expect(taxFree.restockingFee.amount).toBe(100n);
    expect(taxable.restockingFee.amount).toBe(110n);
    expect(taxable.netBalanceDue.amount).toBe(110n);
    expect(Equal.equals(roundTrip(Exchange.ExchangeResult, taxable), taxable)).toBe(true);
  });

  it("issues store credit only for net refunds when requested", () => {
    const result = Effect.runSync(
      Exchange.evaluateExchange({
        returnedCredit: money(2000n),
        replacementTotal: money(1500n),
        issueStoreCredit: true,
      }),
    );

    expect(result.netBalanceDue.amount).toBe(0n);
    expect(result.netRefundDue.amount).toBe(500n);
    expect(result.storeCreditIssued.amount).toBe(500n);
  });

  it("preserves original promo and tax basis for receipt line returns", () => {
    const taxTable = Tax.table(
      [Tax.category("standard", [Tax.exclusiveRate("sales-tax", "Sales tax", 0.1)])],
      "standard",
    );

    const returned = Effect.runSync(
      Pipeline.evaluate(
        Rule.sequence([
          Discount.proRata(Discount.fixed(money(300n), "Coupon", "coupon")),
          Tax.rule(taxTable),
        ]),
        makeState([makeLine("line-1", 1000n), makeLine("line-2", 2000n)]),
      ),
    );

    const refund = Effect.runSync(Refund.lines(returned, ["line-1"]));

    const refunded = Effect.runSync(
      Exchange.evaluateExchange({
        returned,
        returnedLineIds: ["line-1"],
        replacement: makeState([makeLine("line-3", 1500n)]),
        restockingFee: Exchange.fixed(money(100n)),
        issueStoreCredit: true,
      }),
    );

    const replacedCheaper = Effect.runSync(
      Exchange.evaluateExchange({
        returned,
        returnedLineIds: ["line-1"],
        replacement: makeState([makeLine("line-3", 500n)]),
        restockingFee: Exchange.fixed(money(100n)),
        issueStoreCredit: true,
      }),
    );

    expect(refunded.returnedCredit.amount).toBe(990n);
    expect(Money.equal(refunded.returnedCredit, refund.amount)).toBe(true);
    expect(refunded.restockingFee.amount).toBe(100n);
    expect(refunded.netBalanceDue.amount).toBe(610n);
    expect(refunded.netRefundDue.amount).toBe(0n);
    expect(refunded.storeCreditIssued.amount).toBe(0n);
    expect(replacedCheaper.netBalanceDue.amount).toBe(0n);
    expect(replacedCheaper.netRefundDue.amount).toBe(390n);
    expect(replacedCheaper.storeCreditIssued.amount).toBe(390n);
  });

  it("rejects negative credit and replacement totals", () => {
    const negativeCredit = Effect.runSync(
      Exchange.evaluateExchange(money(-1n), money(500n)).pipe(Effect.flip),
    );

    const negativeReplacement = Effect.runSync(
      Exchange.evaluateExchange(money(500n), money(-1n)).pipe(Effect.flip),
    );

    expect(Predicate.isTagged(negativeCredit, "InvalidPricingStateError")).toBe(true);
    expect(Predicate.isTagged(negativeReplacement, "InvalidPricingStateError")).toBe(true);
  });
});
