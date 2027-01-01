// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - @effect/vitest is the pinned test harness
import { describe, expect, it } from "@effect/vitest";
import * as Exchange from "../../src/Exchange.ts";
import * as Package from "../../src/index.ts";
import * as Marketplace from "../../src/Marketplace.ts";
import * as ReceiptText from "../../src/ReceiptText.ts";
import * as ShiftReport from "../../src/ShiftReport.ts";
import * as Subscription from "../../src/Subscription.ts";
import * as TipPool from "../../src/TipPool.ts";

describe("package index", () => {
  it("exposes every public module through the root barrel", () => {
    expect(Package.Exchange.evaluateExchange).toBe(Exchange.evaluateExchange);
    expect(Package.Marketplace.splitReceipt).toBe(Marketplace.splitReceipt);
    expect(Package.ReceiptText.render).toBe(ReceiptText.render);
    expect(Package.ShiftReport.summarize).toBe(ShiftReport.summarize);
    expect(Package.Subscription.prorate).toBe(Subscription.prorate);
    expect(Package.TipPool.distribute).toBe(TipPool.distribute);
  });
});
