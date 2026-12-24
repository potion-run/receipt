// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact marketplace arithmetic
import * as AllocateApi from "@recipt/money/Allocate";
import type { InvalidRatiosError } from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import type * as Model from "./Model.ts";
import { toRate, type PercentInput } from "./Spec.ts";

export interface VendorSplitRule {
  readonly vendorId: string;
  readonly commissionPercent?: PercentInput;
  readonly commissionFixed?: Money.Money<string>;
  readonly facilitatorWithholdsTax?: boolean;
}

export interface ProcessorFeeSpec {
  readonly percent?: PercentInput;
  readonly fixed?: Money.Money<string>;
}

export type LineVendorMap = ReadonlyMap<string, string> | Readonly<Record<string, string>>;

export type MarketplaceError = PricingError | InvalidRatiosError;

export class VendorPayout extends Schema.Class<VendorPayout, { readonly brand: unique symbol }>(
  "VendorPayout",
)({
  vendorId: Schema.String,
  gross: Money.Schema,
  commission: Money.Schema,
  processorFee: Money.Schema,
  taxWithheld: Money.Schema,
  netPayout: Money.Schema,
}) {
  get grossSales(): Money.Money<string> {
    return this.gross;
  }

  get platformCommission(): Money.Money<string> {
    return this.commission;
  }

  get facilitatorTaxWithheld(): Money.Money<string> {
    return this.taxWithheld;
  }

  get processorFeeShare(): Money.Money<string> {
    return this.processorFee;
  }

  get net(): Money.Money<string> {
    return this.netPayout;
  }
}

export class MarketplaceBreakdown extends Schema.Class<
  MarketplaceBreakdown,
  { readonly brand: unique symbol }
>("MarketplaceBreakdown")({
  payouts: Schema.Array(VendorPayout),
  totalPlatformCommission: Money.Schema,
  totalProcessorFee: Money.Schema,
  facilitatorTaxWithheld: Money.Schema,
}) {
  get vendorPayouts(): ReadonlyArray<VendorPayout> {
    return this.payouts;
  }

  get totalCommission(): Money.Money<string> {
    return this.totalPlatformCommission;
  }

  get processorFee(): Money.Money<string> {
    return this.totalProcessorFee;
  }

  get taxWithheld(): Money.Money<string> {
    return this.facilitatorTaxWithheld;
  }
}

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const isReadonlyMap = (map: LineVendorMap): map is ReadonlyMap<string, string> =>
  Predicate.hasProperty(map, "get") && Predicate.hasProperty(map, Symbol.iterator);

const vendorForLine = (map: LineVendorMap, lineId: string): Option.Option<string> =>
  isReadonlyMap(map)
    ? Option.fromUndefinedOr(map.get(lineId))
    : Option.fromUndefinedOr(map[lineId]);

const sumMoney = (
  zero: Money.Money<string>,
  amounts: ReadonlyArray<Money.Money<string>>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.reduce(
    amounts,
    () => zero,
    (total, amount) => Money.add(total, amount),
  );

const percentRate = (
  field: string,
  percent?: PercentInput,
): Effect.Effect<Rational.Rational, InvalidPricingStateError> =>
  Effect.gen(function* () {
    if (percent === undefined) {
      return Rational.fromBigInt(0n);
    }

    if (Predicate.isNumber(percent) && !Number.isFinite(percent)) {
      return yield* invalid(field, `${field} must be finite`);
    }

    if (Predicate.isString(percent) && Str.trim(percent).length === 0) {
      return yield* invalid(field, `${field} must not be empty`);
    }

    const rate = toRate(percent);

    if (Rational.isNegative(rate)) {
      return yield* invalid(field, `${field} must be non-negative`);
    }

    return rate;
  });

const fixedAmount = (
  field: string,
  zero: Money.Money<string>,
  amount?: Money.Money<string>,
): Effect.Effect<Money.Money<string>, PricingError> =>
  Effect.gen(function* () {
    if (amount === undefined) {
      return zero;
    }

    if (Money.isNegative(amount)) {
      return yield* invalid(field, `${field} must be non-negative`);
    }

    return yield* Money.add(zero, amount);
  });

const vendorWeights = (
  currency: Model.ReceiptSnapshot["currency"],
  grosses: ReadonlyArray<Money.Money<string>>,
): ReadonlyArray<bigint> => {
  const maxScale = Array.reduce(grosses, 0, (current, gross) => Math.max(current, gross.scale));

  const weights = Array.map(
    grosses,
    (gross) => Money.abs(gross).amount * currency.base ** BigInt(maxScale - gross.scale),
  );

  return Array.some(weights, (weight) => weight > 0n) ? weights : Array.map(grosses, () => 1n);
};

interface VendorEntry {
  readonly rule: VendorSplitRule;
  readonly gross: Money.Money<string>;
}

export const splitReceipt = (
  receipt: Model.ReceiptSnapshot,
  lineVendorMap: LineVendorMap,
  rules: ReadonlyArray<VendorSplitRule>,
  processorFee?: ProcessorFeeSpec,
): Effect.Effect<MarketplaceBreakdown, MarketplaceError> =>
  Effect.gen(function* () {
    if (receipt.lines.length === 0) {
      return yield* invalid("lines", "Marketplace split requires at least one line");
    }

    const duplicateRule = Array.findFirst(rules, (rule, index) =>
      Array.some(
        rules,
        (other, otherIndex) => otherIndex !== index && other.vendorId === rule.vendorId,
      ),
    );

    if (Option.isSome(duplicateRule)) {
      return yield* invalid(
        "rules",
        `Duplicate split rule for vendor: ${duplicateRule.value.vendorId}`,
      );
    }

    const zero = yield* Money.zero(receipt.currency, receipt.totals.grandTotal.scale);

    const rawGrosses = yield* Effect.forEach(receipt.lines, (line) => Ledger.lineGross(line), {
      concurrency: 1,
    });

    const grosses = yield* Effect.forEach(rawGrosses, (gross) => Money.add(zero, gross), {
      concurrency: 1,
    });

    const assigned = yield* Effect.forEach(
      receipt.lines,
      (line, index) =>
        Effect.gen(function* () {
          const vendorId = vendorForLine(lineVendorMap, line.id);

          if (Option.isNone(vendorId)) {
            return yield* invalid("lineVendorMap", `Missing vendor mapping for line: ${line.id}`);
          }

          const rule = Array.findFirst(rules, (candidate) => candidate.vendorId === vendorId.value);

          if (Option.isNone(rule)) {
            return yield* invalid("rules", `Missing split rule for vendor: ${vendorId.value}`);
          }

          const gross = grosses[index];

          if (gross === undefined) {
            return yield* invalid("lines", `Missing gross total for line: ${line.id}`);
          }

          return { lineId: line.id, vendorId: vendorId.value, gross };
        }),
      { concurrency: 1 },
    );

    const activeRules = Array.filter(rules, (rule) =>
      Array.some(assigned, (entry) => entry.vendorId === rule.vendorId),
    );

    const entries: ReadonlyArray<VendorEntry> = yield* Effect.forEach(
      activeRules,
      (rule) =>
        Effect.gen(function* () {
          const vendorLines = Array.filter(assigned, (entry) => entry.vendorId === rule.vendorId);

          const gross = yield* sumMoney(
            zero,
            Array.map(vendorLines, (entry) => entry.gross),
          );

          return { rule, gross };
        }),
      { concurrency: 1 },
    );

    const weights = vendorWeights(
      receipt.currency,
      Array.map(entries, (entry) => entry.gross),
    );

    const vendorShares = yield* AllocateApi.allocate(
      receipt.totals.grandTotal,
      weights,
      "highest-value",
    );

    const taxLineOwners = Array.map(receipt.taxLines, (taxLine) => {
      const owner = Array.findFirst(
        assigned,
        (entry) => taxLine.id === entry.lineId || Str.startsWith(`${entry.lineId}:`)(taxLine.id),
      );

      return { taxLine, vendorId: Option.isSome(owner) ? owner.value.vendorId : undefined };
    });

    const taxLinesTotal = yield* sumMoney(
      zero,
      Array.map(receipt.taxLines, (taxLine) => taxLine.amount),
    );

    const residualTax = yield* Money.subtract(receipt.totals.tax, taxLinesTotal);

    const genericTaxTotal = yield* sumMoney(
      residualTax,
      Array.map(
        Array.filter(taxLineOwners, (entry) => entry.vendorId === undefined),
        (entry) => entry.taxLine.amount,
      ),
    );

    const genericTaxShares = yield* AllocateApi.allocate(genericTaxTotal, weights, "highest-value");

    const taxShares = yield* Effect.forEach(
      entries,
      (entry, index) =>
        Effect.gen(function* () {
          const genericShare = genericTaxShares[index];

          if (genericShare === undefined) {
            return yield* invalid(
              "tax",
              `Missing tax allocation for vendor: ${entry.rule.vendorId}`,
            );
          }

          const directTax = yield* sumMoney(
            zero,
            Array.map(
              Array.filter(taxLineOwners, (owner) => owner.vendorId === entry.rule.vendorId),
              (owner) => owner.taxLine.amount,
            ),
          );

          return yield* Money.add(directTax, genericShare);
        }),
      { concurrency: 1 },
    );

    const processorRate = yield* percentRate("processorFee.percent", processorFee?.percent);
    const processorPercentFee = yield* Money.multiply(receipt.totals.grandTotal, processorRate);
    const processorFixedFee = yield* fixedAmount("processorFee.fixed", zero, processorFee?.fixed);
    const totalProcessorFee = yield* Money.add(processorPercentFee, processorFixedFee);

    const processorShares = yield* AllocateApi.allocate(
      totalProcessorFee,
      weights,
      "highest-value",
    );

    const payouts = yield* Effect.forEach(
      entries,
      (entry, index) =>
        Effect.gen(function* () {
          const share = vendorShares[index];
          const taxShare = taxShares[index];
          const processorShare = processorShares[index];

          if (share === undefined || taxShare === undefined || processorShare === undefined) {
            return yield* invalid(
              "payouts",
              `Missing payout allocation for vendor: ${entry.rule.vendorId}`,
            );
          }

          const rate = yield* percentRate("commissionPercent", entry.rule.commissionPercent);
          const percentCommission = yield* Money.multiply(entry.gross, rate);

          const fixedCommission = yield* fixedAmount(
            "commissionFixed",
            zero,
            entry.rule.commissionFixed,
          );

          const commission = yield* Money.add(percentCommission, fixedCommission);
          const taxWithheld = entry.rule.facilitatorWithholdsTax === true ? taxShare : zero;

          const afterCommission = yield* Money.subtract(share, commission);
          const afterTax = yield* Money.subtract(afterCommission, taxWithheld);
          const netPayout = yield* Money.subtract(afterTax, processorShare);

          return VendorPayout.make({
            vendorId: entry.rule.vendorId,
            gross: entry.gross,
            commission,
            processorFee: processorShare,
            taxWithheld,
            netPayout,
          });
        }),
      { concurrency: 1 },
    );

    const totalPlatformCommission = yield* sumMoney(
      zero,
      Array.map(payouts, (payout) => payout.commission),
    );

    const facilitatorTaxWithheld = yield* sumMoney(
      zero,
      Array.map(payouts, (payout) => payout.taxWithheld),
    );

    return MarketplaceBreakdown.make({
      payouts,
      totalPlatformCommission,
      totalProcessorFee,
      facilitatorTaxWithheld,
    });
  });
