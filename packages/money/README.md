# @recipt/money

Effect v4-native money arithmetic for the `recipt` monorepo. `Money<C>` stores an integer `amount: bigint`, a typed `Currency<C>` (`code`, `base: bigint`, `exponent`), and a `scale`. It implements Effect's `Equal`, `Hash`, `Pipeable`, and `Inspectable` protocols, and every operation is immutable.

The package is ESM-only, marked `sideEffects: false`, and exposes granular subpaths so each currency and module can be imported independently. Fallible operations return `Effect` values with typed `Schema.TaggedError` failures instead of throwing.

## Modules

| Subpath                               | Exports                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `@recipt/money/Money`                 | `Money`, `MoneySnapshot`, `make`, `fromMinorUnits`, `fromBigDecimal`, `zero`, `add`, `subtract`, `multiply`, `negate`, `abs`, `normalizeScale`, `transformScale`, `trimScale`, `equal`, `compare`, comparison predicates, `minimum`, `maximum`, `haveSameCurrency`, sign/sub-unit checks, `toDecimal`, `toUnits`, `toSnapshot`, `Schema`, `Order`, `Combiner` |
| `@recipt/money/Currency`              | `Currency`, `make`, `isCurrency`, `Schema`                                                                 |
| `@recipt/money/currencies/*`          | Per-currency constants such as `@recipt/money/currencies/USD`, `.../EUR`, `.../JPY`, `.../KWD`, `.../MGA` |
| `@recipt/money/Allocate`              | `allocate`, `Ratio`, `ScaledRatio`, `RemainderStrategy` (`first`, `last`, `largest-remainder`, `highest-value`) |
| `@recipt/money/Convert`               | `convert`                                                                                                  |
| `@recipt/money/Rounding`              | `RoundingMode`, `RoundingPolicy` (`Context.Reference`, default `"half-even"`)                              |
| `@recipt/money/Format`                | `format`, `FormatOptions`                                                                                  |
| `@recipt/money/Error`                 | `CurrencyMismatchError`, `InvalidScaleError`, `InvalidRatiosError`, `DivisionByZeroError`, `InvalidAmountError` |

## Example

```ts
import * as Money from "@recipt/money/Money";
import { USD } from "@recipt/money/currencies/USD";
import * as Effect from "effect/Effect";

const program = Effect.gen(function* () {
  const price = yield* Money.fromMinorUnits(USD, 1050n);
  const fee = yield* Money.fromMinorUnits(USD, 250n);
  const total = yield* Money.add(price, fee);
  const shares = yield* Money.allocate(total, [1n, 1n]);

  return {
    total: yield* Money.toDecimal(total),
    shareAmounts: shares.map((share) => share.amount),
  };
});

const result = await Effect.runPromise(program);
```

Common failure types: `CurrencyMismatchError` (`add`, `subtract`, `compare`, `normalizeScale`), `InvalidScaleError` (`make`, `transformScale`, `convert`), `InvalidRatiosError` (`allocate`), and `InvalidAmountError` (`fromBigDecimal`, `toDecimal` for non-decimal bases). Pure helpers include `equal`, `negate`, `abs`, `trimScale`, `toUnits`, `toSnapshot`, `isZero`, `isPositive`, `isNegative`, `hasSubUnits`, and `haveSameCurrency`.

`Rounding.RoundingPolicy` supplies the default rounding mode for `multiply`, `transformScale`, and `convert` when no explicit mode is passed. `Format.format(money, locale, options?)` uses `Intl.NumberFormat` with currency-aware scale handling.

## Dinero.js v2 migration

| Dinero.js v2                                             | `@recipt/money`                                                                                   | Notes                                                                                                                       |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `import { USD } from "dinero.js/currencies"`              | `import { USD } from "@recipt/money/currencies/USD"`                                              | Currencies are exported as individual subpaths; `base` is a `bigint`.                                                       |
| `dinero({ amount: 500, currency: USD })`                  | `Money.fromMinorUnits(USD, 500n)`                                                                 | Returns `Effect<Money<"USD">, InvalidScaleError>`. Use `Money.make(USD, 35n, 3)` for an explicit scale.                      |
| `dinero.js/bigint`                                        | `@recipt/money/Money`                                                                             | No separate variant; all amounts are `bigint`.                                                                               |
| `add(a, b)` / `subtract(a, b)`                            | `Money.add(a, b)` / `Money.subtract(a, b)`                                                        | Effect-valued, fail with `CurrencyMismatchError`; also support data-last piping.                                             |
| `multiply(d, 4)`                                          | `Money.multiply(d, 4n)`                                                                           | Fractional multipliers use `effect/Rational`, e.g. `Money.multiply(d, Rational.makeUnsafe(21n, 10n), "half-even")`.          |
| `allocate(d, [50, 50])`                                   | `Money.allocate(d, [50n, 50n])`                                                                   | Ratios are `bigint` or `{ amount: bigint; scale: number }`; pass a `RemainderStrategy` as the third argument if needed.      |
| `convert(d, EUR, rates)`                                  | `Money.convert(d, EUR, Rational.makeUnsafe(89n, 100n))`                                           | Pass one exact `effect/Rational` rate and an optional rounding mode.                                                         |
| `normalizeScale([a, b])`                                  | `Money.normalizeScale([a, b])`                                                                    | Effect-valued; fails with `CurrencyMismatchError`.                                                                           |
| `transformScale(d, 4, up)`                                | `Money.transformScale(d, 4, "ceil")`                                                              | Effect-valued; rounding modes are `effect/BigDecimal` strings (`ceil`, `floor`, `to-zero`, `from-zero`, `half-ceil`, `half-floor`, `half-even`, `half-odd`, `half-to-zero`, `half-from-zero`). |
| `trimScale(d)`                                            | `Money.trimScale(d)`                                                                              | Pure.                                                                                                                       |
| `equal(a, b)` / `compare(a, b)`                           | `Money.equal(a, b)` / `Money.compare(a, b)`                                                       | `equal` is pure boolean; `compare` is Effect-valued and fails with `CurrencyMismatchError`. `lessThan`, `greaterThan`, etc. are also Effect-valued. |
| `hasSubUnits(d)`, `isZero(d)`, `isPositive(d)`, `isNegative(d)` | `Money.hasSubUnits(d)`, `Money.isZero(d)`, `Money.isPositive(d)`, `Money.isNegative(d)`     | Pure boolean helpers. `Money.haveSameCurrency([...])` checks a non-empty set.                                                 |
| `toDecimal(d)`                                            | `Money.toDecimal(d)`                                                                              | Returns `Effect<string, InvalidAmountError>`; decimal-base currencies only.                                                   |
| `toUnits(d)`                                              | `Money.toUnits(d)`                                                                                | Returns `ReadonlyArray<bigint>`; no transformer callback. Use `Format.format(d, locale)` for localized display.               |
| `toSnapshot(d)`                                           | `Money.toSnapshot(d)`                                                                             | Returns `{ amount: bigint, currency, scale }`. Use `Money.Schema` for Effect Schema codecs.                                  |
| Rounding helpers `up`, `down`, `halfEven`, `halfUp`, `halfAwayFromZero`, ... | Mode strings (`"ceil"`, `"floor"`, `"half-even"`, `"half-ceil"`, `"half-from-zero"`, ...) or `Rounding.RoundingPolicy` | Pass the mode explicitly or provide the policy reference.                                                                    |
| Custom currency `{ code, base, exponent }`                | `Currency.make("GBP", 10n, 2)`                                                                    | Single `bigint` base only; multi-base arrays are not supported.                                                               |
| Thrown assertions                                         | `Schema.TaggedError` failures in the Effect error channel                                         | Handle with Effect combinators such as `Effect.catchTag`.                                                                    |
