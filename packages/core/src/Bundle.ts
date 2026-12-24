import * as AllocateApi from "@recipt/money/Allocate";
import type { RemainderStrategy } from "@recipt/money/Allocate";
import type {
  CurrencyMismatchError,
  InvalidRatiosError,
  InvalidScaleError,
} from "@recipt/money/Error";
import * as Money from "@recipt/money/Money";
import * as Count from "@recipt/units/Count";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { InvalidPricingStateError, type PricingError } from "./Error.ts";
import * as Ledger from "./Ledger.ts";
import * as Model from "./Model.ts";

export class BundleComponent extends Schema.Class<
  BundleComponent,
  { readonly brand: unique symbol }
>("BundleComponent")({
  line: Model.LineItem,
}) {}

export class BundleItem extends Schema.Class<BundleItem, { readonly brand: unique symbol }>(
  "BundleItem",
)({
  id: Schema.String,
  name: Schema.String,
  price: Money.Schema,
  components: Schema.Array(BundleComponent),
}) {
  get bundlePrice(): Money.Money<string> {
    return this.price;
  }
}

export type BundleError = PricingError | InvalidRatiosError;

const invalid = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const componentWeights = (
  bundle: BundleItem,
): Effect.Effect<ReadonlyArray<bigint>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(bundle.price.currency, bundle.price.scale);

    const rawGrosses = yield* Effect.forEach(
      bundle.components,
      (component) => Ledger.lineGross(component.line),
      { concurrency: 1 },
    );

    const grosses = yield* Effect.forEach(rawGrosses, (gross) => Money.add(zero, gross), {
      concurrency: 1,
    });

    const maxScale = Array.reduce(grosses, bundle.price.scale, (current, gross) =>
      Math.max(current, gross.scale),
    );

    const weights = Array.map(
      grosses,
      (gross) =>
        Money.abs(gross).amount * bundle.price.currency.base ** BigInt(maxScale - gross.scale),
    );

    return Array.some(weights, (weight) => weight > 0n)
      ? weights
      : Array.map(bundle.components, () => 1n);
  });

const modifiersTotal = (
  line: Model.LineItem,
): Effect.Effect<Money.Money<string>, CurrencyMismatchError | InvalidScaleError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(line.unitPrice.currency, line.unitPrice.scale);

    const amounts = yield* Effect.forEach(line.modifiers, Ledger.modifierAmount, {
      concurrency: 1,
    });

    return yield* Effect.reduce(
      amounts,
      () => zero,
      (total, amount) => Money.add(total, amount),
    );
  });

const expandComponent = (
  bundle: BundleItem,
  component: BundleComponent,
  share: Money.Money<string>,
): Effect.Effect<Model.LineItem, BundleError> =>
  Effect.gen(function* () {
    const zero = yield* Money.zero(bundle.price.currency, bundle.price.scale);
    const normalizedShare = yield* Money.add(zero, share);
    const modifiers = yield* modifiersTotal(component.line);

    if (yield* Money.lessThan(normalizedShare, modifiers)) {
      return yield* invalid(
        "components",
        `Component modifiers exceed allocated share: ${component.line.id}`,
      );
    }

    const unitPrice = yield* Money.subtract(normalizedShare, modifiers);

    if (Money.isNegative(unitPrice)) {
      return yield* invalid(
        "components",
        `Component modifiers exceed allocated share: ${component.line.id}`,
      );
    }

    return Model.LineItem.make(
      Object.assign({}, component.line, {
        id: `${bundle.id}:${component.line.id}`,
        quantity: Count.each(1),
        unitPrice,
      }),
    );
  });

export const expandBundle = (
  bundle: BundleItem,
  strategy: RemainderStrategy = "highest-value",
): Effect.Effect<ReadonlyArray<Model.LineItem>, BundleError> =>
  Effect.gen(function* () {
    if (bundle.components.length === 0) {
      return yield* invalid("components", "Bundle requires at least one component");
    }

    if (!Money.isPositive(bundle.price)) {
      return yield* invalid("price", "Bundle price must be positive");
    }

    const weights = yield* componentWeights(bundle);
    const shares = yield* AllocateApi.allocate(bundle.price, weights, strategy);

    return yield* Effect.forEach(
      bundle.components,
      (component, index) =>
        Effect.gen(function* () {
          const share = shares[index];

          if (share === undefined) {
            return yield* invalid(
              "components",
              `Missing allocation for component: ${component.line.id}`,
            );
          }

          return yield* expandComponent(bundle, component, share);
        }),
      { concurrency: 1 },
    );
  });
