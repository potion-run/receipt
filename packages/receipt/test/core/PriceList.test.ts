import { describe, expect, it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";
import * as Model from "../../src/Model.ts";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Arbitrary and effect/testing are pinned test APIs
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as Pipeline from "../../src/Pipeline.ts";
import * as PriceList from "../../src/PriceList.ts";
import * as Count from "../../src/units/Count.ts";

const money = (amount: bigint): Money.Money<string> => Effect.runSync(Money.make(USD, amount, 2));

const entry = (id: string, sku: string, amount: bigint, priority = 0): PriceList.PriceEntry =>
  PriceList.PriceEntry.make({
    id,
    sku,
    unitPrice: money(amount),
    priority,
  });

const channelEntry = (
  id: string,
  sku: string,
  amount: bigint,
  channel: string,
  priority = 0,
): PriceList.PriceEntry =>
  PriceList.PriceEntry.make({
    id,
    sku,
    unitPrice: money(amount),
    priority,
    channel,
  });

const groupEntry = (
  id: string,
  sku: string,
  amount: bigint,
  customerGroup: string,
  priority = 0,
): PriceList.PriceEntry =>
  PriceList.PriceEntry.make({
    id,
    sku,
    unitPrice: money(amount),
    priority,
    customerGroup,
  });

const scopedEntry = (
  id: string,
  sku: string,
  amount: bigint,
  channel: string,
  customerGroup: string,
  priority = 0,
): PriceList.PriceEntry =>
  PriceList.PriceEntry.make({
    id,
    sku,
    unitPrice: money(amount),
    priority,
    channel,
    customerGroup,
  });

const instant = (iso: string): DateTime.Utc => DateTime.makeUnsafe(iso);

const makeWindow = (startIso: string, endIso: string): PriceList.PriceWindow =>
  PriceList.PriceWindow.make({
    start: instant(startIso),
    end: instant(endIso),
  });

const makeLine = (id: string, amount: bigint, sku?: string, quantity = 1): Model.LineItem =>
  sku === undefined
    ? Model.LineItem.make({
        id,
        name: id,
        quantity: Count.each(quantity),
        unitPrice: money(amount),
        modifiers: [],
      })
    : Model.LineItem.make({
        id,
        sku,
        name: id,
        quantity: Count.each(quantity),
        unitPrice: money(amount),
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

describe("PriceList resolution", () => {
  it.effect(
    "filters entries by sku, channel, and customer group and selects the lowest price",
    () =>
      Effect.gen(function* () {
        const list = PriceList.PriceList.make({
          entries: [
            entry("base", "COFFEE", 500n),
            channelEntry("web", "COFFEE", 450n, "web"),
            groupEntry("vip", "COFFEE", 400n, "vip"),
            scopedEntry("web-vip", "COFFEE", 380n, "web", "vip"),
            entry("tea", "TEA", 100n),
          ],
        });

        const webVip = yield* PriceList.resolveEntry(
          list,
          "COFFEE",
          PriceList.PriceContext.make({ channel: "web", customerGroup: "vip" }),
        );

        const webOnly = yield* PriceList.resolveEntry(
          list,
          "COFFEE",
          PriceList.PriceContext.make({ channel: "web" }),
        );

        const vipOnly = yield* PriceList.resolveEntry(
          list,
          "COFFEE",
          PriceList.PriceContext.make({ customerGroup: "vip" }),
        );

        const base = yield* PriceList.resolveEntry(list, "COFFEE", PriceList.PriceContext.make({}));

        const store = yield* PriceList.resolveEntry(
          list,
          "COFFEE",
          PriceList.PriceContext.make({ channel: "store" }),
        );

        const price = yield* PriceList.resolvePrice(
          list,
          "COFFEE",
          PriceList.PriceContext.make({ channel: "web", customerGroup: "vip" }),
        );

        expect(Option.getOrUndefined(webVip)?.id).toBe("web-vip");
        expect(Option.getOrUndefined(webVip)?.unitPrice.amount).toBe(380n);
        expect(Option.getOrUndefined(webOnly)?.id).toBe("web");
        expect(Option.getOrUndefined(vipOnly)?.id).toBe("vip");
        expect(Option.getOrUndefined(base)?.id).toBe("base");
        expect(Option.getOrUndefined(store)?.id).toBe("base");
        expect(Option.getOrUndefined(price)?.amount).toBe(380n);

        const missingEntry = yield* PriceList.resolveEntry(
          list,
          "MISSING",
          PriceList.PriceContext.make({}),
        );

        expect(Option.isNone(missingEntry)).toBe(true);
      }),
  );

  it.effect("uses priority with a lowest-price tie break and ignores ineligible entries", () =>
    Effect.gen(function* () {
      const list = PriceList.PriceList.make({
        entries: [
          entry("low", "TEA", 100n, 1),
          entry("mid", "TEA", 300n, 5),
          entry("high-expensive", "TEA", 500n, 10),
          entry("high-cheaper", "TEA", 450n, 10),
          channelEntry("channel-high", "TEA", 50n, "web", 100),
        ],
      });

      const lowest = yield* PriceList.resolveEntry(
        list,
        "TEA",
        PriceList.PriceContext.make({}),
        "lowest",
      );

      const priority = yield* PriceList.resolveEntry(
        list,
        "TEA",
        PriceList.PriceContext.make({}),
        "priority",
      );

      const channelPriority = yield* PriceList.resolveEntry(
        list,
        "TEA",
        PriceList.PriceContext.make({ channel: "web" }),
        "priority",
      );

      expect(Option.getOrUndefined(lowest)?.id).toBe("low");
      expect(Option.getOrUndefined(priority)?.id).toBe("high-cheaper");
      expect(Option.getOrUndefined(channelPriority)?.id).toBe("channel-high");
    }),
  );

  it.effect("matches DateTime windows against the context window", () =>
    Effect.gen(function* () {
      const happyHour = PriceList.PriceEntry.make({
        id: "happy",
        sku: "WINE",
        unitPrice: money(900n),
        priority: 10,
        window: makeWindow("2025-01-01T15:00:00.000Z", "2025-01-01T17:00:00.000Z"),
      });

      const list = PriceList.PriceList.make({
        entries: [entry("regular", "WINE", 1500n), happyHour],
      });

      const during = yield* PriceList.resolveEntry(
        list,
        "WINE",
        PriceList.PriceContext.make({
          window: makeWindow("2025-01-01T16:00:00.000Z", "2025-01-01T16:30:00.000Z"),
        }),
      );

      const outside = yield* PriceList.resolveEntry(
        list,
        "WINE",
        PriceList.PriceContext.make({
          window: makeWindow("2025-01-01T14:00:00.000Z", "2025-01-01T14:30:00.000Z"),
        }),
      );

      const pricedWindow = yield* PriceList.resolveEntry(
        list,
        "WINE",
        PriceList.PriceContext.make({
          window: makeWindow("2025-01-01T16:00:00.000Z", "2025-01-01T16:30:00.000Z"),
        }),
      );

      expect(Option.getOrUndefined(during)?.id).toBe("happy");
      expect(Option.getOrUndefined(outside)?.id).toBe("regular");
      expect(Option.getOrUndefined(pricedWindow)?.unitPrice.amount).toBe(900n);
    }),
  );

  it.effect("resolves and overrides matching line unit prices with a PricingRule", () =>
    Effect.gen(function* () {
      const list = PriceList.PriceList.make({
        entries: [
          entry("base", "COFFEE", 500n),
          scopedEntry("web-vip", "COFFEE", 380n, "web", "vip"),
        ],
      });

      const discountedLine = Model.LineItem.make({
        id: "line-1",
        sku: "COFFEE",
        name: "Coffee",
        quantity: Count.each(2),
        unitPrice: money(500n),
        modifiers: [],
        tags: ["featured"],
        seat: "seat-1",
        course: "main",
        isDiscountable: false,
        isTaxExempt: true,
      });

      const lines = [discountedLine, makeLine("line-2", 700n), makeLine("line-3", 200n, "TEA")];

      const state = makeState(lines);

      const priceRule = PriceList.rule(
        list,
        PriceList.PriceContext.make({ channel: "web", customerGroup: "vip" }),
        "lowest",
      );

      const result = yield* Pipeline.evaluate(priceRule, state);
      const updated = result.lines[0];

      expect(updated?.unitPrice.amount).toBe(380n);
      expect(updated?.quantity).toBe(discountedLine.quantity);
      expect(updated?.tags).toEqual(["featured"]);
      expect(updated?.seat).toBe("seat-1");
      expect(updated?.course).toBe("main");
      expect(updated?.isDiscountable).toBe(false);
      expect(updated?.isTaxExempt).toBe(true);
      expect(result.lines[1]?.unitPrice.amount).toBe(700n);
      expect(result.lines[2]?.unitPrice.amount).toBe(200n);
      expect(Equal.equals(state, makeState(lines))).toBe(true);
    }),
  );
});

describe("PriceList happy-hour clock windows", () => {
  it.effect("resolves time-windowed prices across TestClock transitions", () =>
    Effect.gen(function* () {
      const list = PriceList.PriceList.make({
        entries: [
          entry("regular", "WINE", 1500n),
          PriceList.PriceEntry.make({
            id: "happy-hour",
            sku: "WINE",
            unitPrice: money(900n),
            priority: 10,
            channel: "dine-in",
            window: makeWindow("2025-01-01T15:00:00.000Z", "2025-01-01T17:00:00.000Z"),
          }),
        ],
      });

      const state = makeState([makeLine("line-1", 1500n, "WINE", 2)]);

      const priceRule = PriceList.rule(
        list,
        PriceList.PriceContext.make({ channel: "dine-in" }),
        "lowest",
      );

      yield* TestClock.setTime(
        DateTime.makeUnsafe("2025-01-01T14:00:00.000Z").pipe(DateTime.toEpochMillis),
      );

      const before = yield* Pipeline.evaluate(priceRule, state);
      yield* TestClock.adjust("1 hour");
      const start = yield* Pipeline.evaluate(priceRule, state);
      yield* TestClock.adjust("90 minutes");
      const middle = yield* Pipeline.evaluate(priceRule, state);
      yield* TestClock.adjust("30 minutes");
      const end = yield* Pipeline.evaluate(priceRule, state);
      yield* TestClock.adjust("1 minute");
      const after = yield* Pipeline.evaluate(priceRule, state);

      expect([
        before.lines[0]?.unitPrice.amount,
        start.lines[0]?.unitPrice.amount,
        middle.lines[0]?.unitPrice.amount,
        end.lines[0]?.unitPrice.amount,
        after.lines[0]?.unitPrice.amount,
      ]).toEqual([1500n, 900n, 900n, 900n, 1500n]);
    }),
  );
});

interface RawEntry {
  readonly amount: bigint;
  readonly priority: number;
  readonly channelIndex: number;
  readonly groupIndex: number;
}

interface LowestCase {
  readonly entries: ReadonlyArray<RawEntry>;
  readonly channelIndex: number;
  readonly groupIndex: number;
}

const amountArb = Arbitrary.schema(
  Schema.BigInt.check(Schema.isBetweenBigInt({ minimum: 1n, maximum: 100000n })),
);

const priorityArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 5 })),
);

const indexArb = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })));

const rawEntryArb: Arbitrary.Arbitrary<RawEntry> = Arbitrary.map(
  Arbitrary.all([amountArb, priorityArb, indexArb, indexArb]),
  ([amount, priority, channelIndex, groupIndex]) => ({
    amount,
    priority,
    channelIndex,
    groupIndex,
  }),
);

const lowestCaseArb: Arbitrary.Arbitrary<LowestCase> = Arbitrary.map(
  Arbitrary.all([Arbitrary.array(rawEntryArb, { minLength: 1, maxLength: 5 }), indexArb, indexArb]),
  ([entries, channelIndex, groupIndex]) => ({ entries, channelIndex, groupIndex }),
);

const channels: ReadonlyArray<string> = ["web", "store"];

const groups: ReadonlyArray<string> = ["retail", "vip"];

describe("PriceList property invariants", () => {
  it.effect.prop(
    "lowest never resolves above any eligible entry price",
    { testCase: lowestCaseArb },
    ({ testCase }) =>
      Effect.gen(function* () {
        const context = PriceList.PriceContext.make({
          channel: channels[testCase.channelIndex],
          customerGroup: groups[testCase.groupIndex],
        });

        const generated = Array.map(testCase.entries, (raw, index) =>
          PriceList.PriceEntry.make({
            id: `entry-${index}`,
            sku: "SKU",
            unitPrice: money(raw.amount),
            priority: raw.priority,
            channel: channels[raw.channelIndex],
            customerGroup: groups[raw.groupIndex],
          }),
        );

        const list = PriceList.PriceList.make({
          entries: [entry("base", "SKU", 100000n), ...generated],
        });

        const eligible = PriceList.eligibleEntries(list, "SKU", context);
        const resolved = yield* PriceList.resolveEntry(list, "SKU", context, "lowest");

        if (Option.isNone(resolved)) {
          return false;
        }

        const winner = resolved.value;

        const comparisons = yield* Effect.forEach(
          eligible,
          (candidate) => Money.lessThanOrEqual(winner.unitPrice, candidate.unitPrice),
          { concurrency: 1 },
        );

        return (
          eligible.length > 0 &&
          Array.every(comparisons, (value) => value) &&
          Array.some(eligible, (candidate) => candidate.id === winner.id)
        );
      }),
    { arbitrary: { runs: 50, seed: "recipt-core-price-list" } },
  );
});
