# @recipt/units

Exact commerce quantities and rates backed by `effect/Rational`. Quantities carry a compile-time phantom dimension and a runtime dimension check, so incompatible arithmetic is rejected at the type level and guarded at runtime. The package covers commerce dimensions only: `Count`, `Mass`, `Volume`, `Length`, `Duration`, plus `Unit.custom`.

## Modules

| Subpath                      | Exports                                                                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@recipt/units/Quantity`     | `Quantity<U>`, `QuantityValue`, `make`, `defineUnit`, `zero`, `convert`, `valueIn`, `toBase`, `add`, `subtract`, `scale`, `ratio`, `negate`, `abs`, `isZero`, `isPositive`, `isNegative`, `compare`, `Order`, `Schema`, `isQuantity` |
| `@recipt/units/Unit`         | `Unit<Dimension>`, `DimensionOf`, `make`, `custom`, `isUnit`, `Schema`                                                                                                                                  |
| `@recipt/units/Rate`         | `Rate<Num, Den>`, `per`, `at`, `invert`, `compose`, `isRate`                                                                                                                                            |
| `@recipt/units/Count`        | `each`, `pack` (`12 each`), `dozen` (`12 each`), plural aliases, `toEach`/`toPacks`/`toDozens`, `inEach`/`inPacks`/`inDozens`                                                                            |
| `@recipt/units/Mass`         | `g`, `kg`, `oz`, `lb`, full-name aliases, `toGrams`/`toKilograms`/`toOunces`/`toPounds`, `inGrams`/`inKilograms`/`inOunces`/`inPounds`                                                                 |
| `@recipt/units/Volume`       | `ml`, `l`, `flOz`, full-name aliases, `toMilliliters`/`toLiters`/`toFluidOunces`, `inMilliliters`/`inLiters`/`inFluidOunces`                                                                           |
| `@recipt/units/Length`       | `mm`, `cm`, `m`, `in`, `ft`, full-name aliases, `toMillimeters`/`toCentimeters`/`toMeters`/`toInches`/`toFeet`, `inMillimeters`/`inCentimeters`/`inMeters`/`inInches`/`inFeet`                         |
| `@recipt/units/Duration`     | `ms`, `s`, `min`, `h`, `d`, full-name aliases, `toMilliseconds`/`toSeconds`/`toMinutes`/`toHours`/`toDays`, `inMilliseconds`/`inSeconds`/`inMinutes`/`inHours`/`inDays`                               |

Unit constructors accept `bigint`, `number`, `string` (decimal or fraction), or `effect/Rational`, and return a `QuantityValue<Dimension>`. Conversions and `Quantity.toBase`/`valueIn` are exact rational arithmetic; `Quantity.add`, `subtract`, and `ratio` require matching dimensions.

`Rate.per(numerator, denominator)` accepts `Money`, `Quantity`, or rational measures and returns an exact `Rate<Num, Den>`. `Rate.compose` chains compatible rates. `Rate.at(rate, denominator)` applies the rate exactly: when the numerator is `Money`, it returns an `Effect<Money, InvalidScaleError>` and rounds explicitly using a `RoundingMode` argument or `@recipt/money/Rounding.RoundingPolicy`; quantity and rational results are returned directly.

## Example

```ts
import * as Money from "@recipt/money/Money";
import { USD } from "@recipt/money/currencies/USD";
import * as Mass from "@recipt/units/Mass";
import * as Rate from "@recipt/units/Rate";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

const price = Effect.runSync(Money.fromMinorUnits(USD, 499n));
const perPound = Rate.per(price, Mass.lb(1));
const total = Effect.runSync(Rate.at(perPound, Mass.lb("1.35")));

const sameMass = Equal.equals(Mass.kg(1), Mass.g(1000));
```

`Unit.custom(dimension, symbol?, factor?)` defines additional descriptors, and `Quantity.defineUnit(dimension, symbol, factor)` creates a callable unit constructor. `Quantity.Schema`, `Unit.Schema`, and `Rate` values remain compatible with Effect Schema workflows and tree-shaking via subpath imports.
