import { describe, expect, it } from "@effect/vitest";
// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off strictEffectProvide:off - @effect/vitest is the pinned test harness
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Model from "../../src/Model.ts";
import { USD } from "../../src/money/currencies/USD.ts";
import * as Money from "../../src/money/Money.ts";
import * as CheckStore from "../../src/persistence/CheckStore.ts";
import * as Memory from "../../src/persistence/Memory.ts";
import * as ReceiptStore from "../../src/persistence/ReceiptStore.ts";

const makeMoney = (amount: bigint): Money.Money<string> =>
  Effect.runSync(Money.make(USD, amount, 2));

const makeAdjustment = (id: string, amount: bigint): Model.Adjustment =>
  Model.Adjustment.make({
    id,
    label: `Adjustment ${id}`,
    amount: makeMoney(amount),
  });

const makeState = (amount: bigint): Model.PricingState =>
  Model.PricingState.make({
    currency: USD,
    lines: [],
    adjustments: [makeAdjustment("adj-1", amount)],
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
  });

const makeSnapshot = (
  grandTotal: bigint,
  adjustments: ReadonlyArray<Model.Adjustment> = [],
): Model.ReceiptSnapshot =>
  Model.ReceiptSnapshot.make({
    currency: USD,
    lines: [],
    adjustments,
    taxLines: [],
    fees: [],
    tips: [],
    rounding: [],
    totals: Model.Totals.make({
      gross: makeMoney(grandTotal),
      discounts: makeMoney(0n),
      fees: makeMoney(0n),
      tax: makeMoney(0n),
      rounding: makeMoney(0n),
      tip: makeMoney(0n),
      grandTotal: makeMoney(grandTotal),
    }),
  });

describe("Memory CheckStore", () => {
  it.effect("supports create, read, list, update, and remove", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const store = yield* CheckStore.CheckStore;
        const initialState = makeState(100n);
        const created = yield* store.create("check-1", initialState);

        expect(created.id).toBe("check-1");
        expect(created.version).toBe(1);
        expect(Equal.equals(created.state, initialState)).toBe(true);

        const fetched = yield* store.get("check-1");
        expect(Equal.equals(fetched, created)).toBe(true);

        const listed = yield* store.list;
        expect(listed.length).toBe(1);
        expect(listed[0]?.id).toBe("check-1");

        const updatedState = makeState(200n);
        const updated = yield* store.update("check-1", 1, updatedState);
        expect(updated.version).toBe(2);
        expect(Equal.equals(updated.state, updatedState)).toBe(true);

        const afterUpdate = yield* store.get("check-1");
        expect(afterUpdate.version).toBe(2);
        expect(Equal.equals(afterUpdate.state, updatedState)).toBe(true);

        yield* store.remove("check-1");

        const missing = yield* Effect.flip(store.get("check-1"));
        expect(Schema.is(CheckStore.CheckNotFoundError)(missing)).toBe(true);

        const remaining = yield* store.list;
        expect(remaining.length).toBe(0);
      });

      yield* Effect.provide(program, Memory.checkStoreLayer);
    }),
  );

  it.effect("rejects duplicate creation and missing removal", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const store = yield* CheckStore.CheckStore;
        yield* store.create("check-1", makeState(100n));

        const duplicate = yield* Effect.flip(store.create("check-1", makeState(200n)));
        expect(Schema.is(CheckStore.CheckAlreadyExistsError)(duplicate)).toBe(true);

        const original = yield* store.get("check-1");
        expect(original.version).toBe(1);
        expect(original.state.adjustments[0]?.amount.amount).toBe(100n);

        const missing = yield* Effect.flip(store.remove("check-2"));
        expect(Schema.is(CheckStore.CheckNotFoundError)(missing)).toBe(true);
      });

      yield* Effect.provide(program, Memory.checkStoreLayer);
    }),
  );

  it.effect("rejects stale optimistic updates without changing stored state", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const store = yield* CheckStore.CheckStore;
        yield* store.create("check-1", makeState(100n));
        const updated = yield* store.update("check-1", 1, makeState(200n));
        expect(updated.version).toBe(2);

        const conflict = yield* Effect.flip(store.update("check-1", 1, makeState(300n)));

        const conflictError = yield* Schema.decodeUnknownEffect(
          CheckStore.CheckVersionConflictError,
        )(conflict);

        expect(conflictError.checkId).toBe("check-1");
        expect(conflictError.expectedVersion).toBe(1);
        expect(conflictError.actualVersion).toBe(2);

        const current = yield* store.get("check-1");
        expect(current.version).toBe(2);
        expect(current.state.adjustments[0]?.amount.amount).toBe(200n);

        const missing = yield* Effect.flip(store.update("check-2", 1, makeState(400n)));
        expect(Schema.is(CheckStore.CheckNotFoundError)(missing)).toBe(true);
      });

      yield* Effect.provide(program, Memory.checkStoreLayer);
    }),
  );

  it.effect("allows only one concurrent update for the same version", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const store = yield* CheckStore.CheckStore;
        yield* store.create("check-1", makeState(100n));

        const outcomes = yield* Effect.all(
          [
            Effect.result(store.update("check-1", 1, makeState(200n))),
            Effect.result(store.update("check-1", 1, makeState(300n))),
          ],
          { concurrency: 2 },
        );

        const conflicts = Array.filter(
          outcomes,
          (outcome) =>
            Result.isFailure(outcome) &&
            Schema.is(CheckStore.CheckVersionConflictError)(outcome.failure),
        );

        expect(conflicts.length).toBe(1);

        const current = yield* store.get("check-1");
        expect(current.version).toBe(2);
      });

      yield* Effect.provide(program, Memory.checkStoreLayer);
    }),
  );
});

describe("Memory ReceiptStore", () => {
  it.effect("supports save, read, list, and remove", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const store = yield* ReceiptStore.ReceiptStore;
        const missing = yield* Effect.flip(store.get("missing"));

        expect(Schema.is(ReceiptStore.ReceiptNotFoundError)(missing)).toBe(true);

        const snapshot = makeSnapshot(1200n);
        const saved = yield* store.save("receipt-1", snapshot);

        expect(saved.id).toBe("receipt-1");
        expect(Equal.equals(saved.snapshot, snapshot)).toBe(true);

        const fetched = yield* store.get("receipt-1");
        expect(Equal.equals(fetched.snapshot, snapshot)).toBe(true);

        const listed = yield* store.list;
        expect(listed.length).toBe(1);
        expect(listed[0]?.id).toBe("receipt-1");

        yield* store.remove("receipt-1");

        const removed = yield* Effect.flip(store.get("receipt-1"));
        expect(Schema.is(ReceiptStore.ReceiptNotFoundError)(removed)).toBe(true);
      });

      yield* Effect.provide(program, Memory.receiptStoreLayer);
    }),
  );

  it.effect("isolates stored snapshots from caller mutation and overwrite", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const store = yield* ReceiptStore.ReceiptStore;
        const adjustments = [makeAdjustment("adj-1", 50n)];
        const snapshot = makeSnapshot(1200n, adjustments);
        yield* store.save("receipt-1", snapshot);

        adjustments.push(makeAdjustment("adj-2", 75n));

        const firstRead = yield* store.get("receipt-1");
        expect(firstRead.snapshot.adjustments.length).toBe(1);
        expect(firstRead.snapshot.adjustments[0]?.id).toBe("adj-1");
        expect(firstRead.snapshot.totals.grandTotal.amount).toBe(1200n);

        const secondRead = yield* store.get("receipt-1");
        expect(firstRead.snapshot === secondRead.snapshot).toBe(false);
        expect(firstRead.snapshot.adjustments === secondRead.snapshot.adjustments).toBe(false);

        const overwrite = yield* Effect.flip(store.save("receipt-1", makeSnapshot(9999n)));
        expect(Schema.is(ReceiptStore.ReceiptAlreadyExistsError)(overwrite)).toBe(true);

        const stored = yield* store.get("receipt-1");
        expect(stored.snapshot.totals.grandTotal.amount).toBe(1200n);
        expect(stored.snapshot.adjustments.length).toBe(1);
      });

      yield* Effect.provide(program, Memory.receiptStoreLayer);
    }),
  );

  it.effect("provides both stores through the combined memory layer", () =>
    Effect.gen(function* () {
      const program = Effect.gen(function* () {
        const checks = yield* CheckStore.CheckStore;
        const receipts = yield* ReceiptStore.ReceiptStore;
        yield* checks.create("check-1", makeState(100n));
        yield* receipts.save("receipt-1", makeSnapshot(100n));

        const check = yield* checks.get("check-1");
        const receipt = yield* receipts.get("receipt-1");

        expect(check.version).toBe(1);
        expect(receipt.snapshot.totals.grandTotal.amount).toBe(100n);
      });

      yield* Effect.provide(program, Memory.layer);
    }),
  );
});
