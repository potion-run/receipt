// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact monetary arithmetic
import * as Array from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as CombinerApi from "effect/Combiner";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import { dual } from "effect/Function";
import * as Hash from "effect/Hash";
import { NodeInspectSymbol, type Inspectable } from "effect/Inspectable";
import * as OrderApi from "effect/Order";
import type { Ordering } from "effect/Ordering";
import * as Pipeable from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Rational from "effect/Rational";
import * as SchemaApi from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Str from "effect/String";
import * as Currency from "./Currency.ts";
import { CurrencyMismatchError, InvalidAmountError, InvalidScaleError } from "./Error.ts";
import * as Rounding from "./Rounding.ts";

const TypeId = "~recipt/Money";

export interface Money<C extends string = string>
  extends Equal.Equal, Pipeable.Pipeable, Inspectable {
  readonly [TypeId]: typeof TypeId;
  readonly amount: bigint;
  readonly currency: Currency.Currency<C>;
  readonly scale: number;
}

export interface MoneySnapshot<C extends string = string> {
  readonly amount: bigint;
  readonly currency: Currency.Currency<C>;
  readonly scale: number;
}

export const isMoney = (value: unknown): value is Money<string> =>
  Predicate.hasProperty(value, TypeId);

const hasMoneyProperties = (value: Equal.Equal): value is Money<string> =>
  Predicate.hasProperty(value, TypeId) &&
  Predicate.hasProperty(value, "amount") &&
  Predicate.hasProperty(value, "currency") &&
  Predicate.hasProperty(value, "scale");

const canonicalAmount = (
  amount: bigint,
  scale: number,
  base: bigint,
): readonly [bigint, number] => {
  if (amount === 0n) {
    return [0n, 0];
  }

  let nextAmount = amount;
  let nextScale = scale;

  while (nextAmount % base === 0n) {
    nextAmount /= base;
    nextScale -= 1;
  }

  return [nextAmount, nextScale];
};

const equalParts = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
  scale: number,
  that: Money<string>,
): boolean => {
  if (!Equal.equals(currency, that.currency)) {
    return false;
  }

  const [leftAmount, leftScale] = canonicalAmount(amount, scale, currency.base);
  const [rightAmount, rightScale] = canonicalAmount(that.amount, that.scale, that.currency.base);

  return leftAmount === rightAmount && leftScale === rightScale;
};

const hashParts = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
  scale: number,
): number => {
  const [canonical, canonicalScale] = canonicalAmount(amount, scale, currency.base);

  return Hash.combine(
    Hash.combine(Hash.hash(currency), Hash.hash(canonical)),
    Hash.number(canonicalScale),
  );
};

const serializeMoney = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
  scale: number,
) => ({
  _id: "recipt/Money",
  amount: amount.toString(),
  currency: {
    code: currency.code,
    base: currency.base.toString(),
    exponent: currency.exponent,
  },
  scale,
});

const createMoney = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
  scale: number,
): Money<C> => ({
  [TypeId]: TypeId,
  amount,
  currency,
  scale,
  [Equal.symbol](that: Equal.Equal): boolean {
    return hasMoneyProperties(that) && equalParts(currency, amount, scale, that);
  },
  [Hash.symbol](): number {
    return hashParts(currency, amount, scale);
  },
  toString(): string {
    return `Money(${currency.code} ${amount}/${scale})`;
  },
  toJSON() {
    return serializeMoney(currency, amount, scale);
  },
  [NodeInspectSymbol]() {
    return serializeMoney(currency, amount, scale);
  },
  pipe() {
    return Pipeable.pipeArguments(this, arguments);
  },
});

const compareNormalized = (self: Money<string>, that: Money<string>): Ordering => {
  const scale = Math.max(self.scale, that.scale);
  const base = self.currency.base;
  const left = self.amount * base ** BigInt(scale - self.scale);
  const right = that.amount * base ** BigInt(scale - that.scale);

  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
};

const compareCurrencies = (
  self: Currency.Currency<string>,
  that: Currency.Currency<string>,
): Ordering => {
  if (self.code !== that.code) {
    return self.code < that.code ? -1 : 1;
  }

  if (self.base !== that.base) {
    return self.base < that.base ? -1 : 1;
  }

  if (self.exponent !== that.exponent) {
    return self.exponent < that.exponent ? -1 : 1;
  }

  return 0;
};

const scaleUpTo = <C extends string>(money: Money<C>, scale: number): Money<C> => {
  if (scale === money.scale) {
    return money;
  }

  const factor = money.currency.base ** BigInt(scale - money.scale);

  return createMoney(money.currency, money.amount * factor, scale);
};

const mismatch = (self: Money<string>, that: Money<string>) =>
  CurrencyMismatchError.make({
    expected: self.currency.code,
    actual: that.currency.code,
  });

const validateScale = (scale: number): Effect.Effect<number, InvalidScaleError> => {
  if (!Number.isSafeInteger(scale) || scale < 0) {
    return Effect.fail(InvalidScaleError.make({ scale }));
  }

  return Effect.succeed(scale);
};

export const make = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
  scale: number,
): Effect.Effect<Money<C>, InvalidScaleError> =>
  Effect.map(validateScale(scale), () => createMoney(currency, amount, scale));

export const fromMinorUnits = <C extends string>(
  currency: Currency.Currency<C>,
  amount: bigint,
): Effect.Effect<Money<C>, InvalidScaleError> => make(currency, amount, currency.exponent);

export const zero = <C extends string>(
  currency: Currency.Currency<C>,
  scale: number = currency.exponent,
): Effect.Effect<Money<C>, InvalidScaleError> => make(currency, 0n, scale);

export const fromBigDecimal = <C extends string>(
  currency: Currency.Currency<C>,
  decimal: BigDecimal.BigDecimal,
): Effect.Effect<Money<C>, InvalidScaleError | InvalidAmountError> =>
  Effect.gen(function* () {
    const expandedScale = decimal.scale < 0 ? 0 : decimal.scale;

    const expandedValue =
      decimal.scale < 0 ? decimal.value * 10n ** BigInt(-decimal.scale) : decimal.value;

    yield* validateScale(expandedScale);
    const baseFactor = currency.base ** BigInt(expandedScale);
    const decimalFactor = 10n ** BigInt(expandedScale);
    const rational = Rational.makeUnsafe(expandedValue * baseFactor, decimalFactor);

    if (rational.denominator !== 1n) {
      return yield* InvalidAmountError.make({ amount: BigDecimal.format(decimal) });
    }

    return createMoney(currency, rational.numerator, expandedScale);
  });

export const normalizeScale = <C extends string>(
  moneys: readonly [Money<C>, ...ReadonlyArray<Money<C>>],
): Effect.Effect<ReadonlyArray<Money<C>>, CurrencyMismatchError> => {
  const [first, ...rest] = moneys;

  for (const current of rest) {
    if (!Equal.equals(first.currency, current.currency)) {
      return Effect.fail(
        CurrencyMismatchError.make({
          expected: first.currency.code,
          actual: current.currency.code,
        }),
      );
    }
  }

  let maxScale = first.scale;

  for (const current of rest) {
    if (current.scale > maxScale) {
      maxScale = current.scale;
    }
  }

  return Effect.succeed(Array.map(moneys, (money) => scaleUpTo(money, maxScale)));
};

export const transformScale: {
  <C extends string>(
    newScale: number,
    mode?: Rounding.RoundingMode,
  ): (self: Money<C>) => Effect.Effect<Money<C>, InvalidScaleError>;
  <C extends string>(
    self: Money<C>,
    newScale: number,
    mode?: Rounding.RoundingMode,
  ): Effect.Effect<Money<C>, InvalidScaleError>;
} = dual(
  (args) => isMoney(args[0]),
  <C extends string>(
    self: Money<C>,
    newScale: number,
    mode?: Rounding.RoundingMode,
  ): Effect.Effect<Money<C>, InvalidScaleError> =>
    Effect.gen(function* () {
      yield* validateScale(newScale);

      if (newScale >= self.scale) {
        return scaleUpTo(self, newScale);
      }

      const roundingMode = mode ?? (yield* Effect.service(Rounding.RoundingPolicy));
      const divisor = self.currency.base ** BigInt(self.scale - newScale);

      const rounded = Rational.toBigDecimal(Rational.makeUnsafe(self.amount, divisor), {
        scale: 0,
        mode: roundingMode,
      });

      return createMoney(self.currency, rounded.value, newScale);
    }),
);

export const trimScale = <C extends string>(money: Money<C>): Money<C> => {
  let amount = money.amount;
  let scale = money.scale;

  while (scale > money.currency.exponent && amount !== 0n && amount % money.currency.base === 0n) {
    amount /= money.currency.base;
    scale -= 1;
  }

  if (scale === money.scale) {
    return money;
  }

  return createMoney(money.currency, amount, scale);
};

export const add: {
  <C extends string>(
    that: Money<C>,
  ): (self: Money<C>) => Effect.Effect<Money<C>, CurrencyMismatchError>;
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<Money<C>, CurrencyMismatchError>;
} = dual(
  2,
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<Money<C>, CurrencyMismatchError> =>
    Effect.gen(function* () {
      if (!Equal.equals(self.currency, that.currency)) {
        return yield* mismatch(self, that);
      }

      const scale = Math.max(self.scale, that.scale);
      const left = scaleUpTo(self, scale);
      const right = scaleUpTo(that, scale);

      return createMoney(self.currency, left.amount + right.amount, scale);
    }),
);

export const subtract: {
  <C extends string>(
    that: Money<C>,
  ): (self: Money<C>) => Effect.Effect<Money<C>, CurrencyMismatchError>;
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<Money<C>, CurrencyMismatchError>;
} = dual(
  2,
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<Money<C>, CurrencyMismatchError> =>
    Effect.gen(function* () {
      if (!Equal.equals(self.currency, that.currency)) {
        return yield* mismatch(self, that);
      }

      const scale = Math.max(self.scale, that.scale);
      const left = scaleUpTo(self, scale);
      const right = scaleUpTo(that, scale);

      return createMoney(self.currency, left.amount - right.amount, scale);
    }),
);

export const multiply: {
  <C extends string>(
    multiplier: bigint | Rational.Rational,
    mode?: Rounding.RoundingMode,
  ): (self: Money<C>) => Effect.Effect<Money<C>, never>;
  <C extends string>(
    self: Money<C>,
    multiplier: bigint | Rational.Rational,
    mode?: Rounding.RoundingMode,
  ): Effect.Effect<Money<C>, never>;
} = dual(
  (args) => isMoney(args[0]),
  <C extends string>(
    self: Money<C>,
    multiplier: bigint | Rational.Rational,
    mode?: Rounding.RoundingMode,
  ): Effect.Effect<Money<C>, never> => {
    if (!Rational.isRational(multiplier)) {
      return Effect.succeed(createMoney(self.currency, self.amount * multiplier, self.scale));
    }

    return Effect.gen(function* () {
      const roundingMode = mode ?? (yield* Effect.service(Rounding.RoundingPolicy));

      const rational = Rational.makeUnsafe(
        self.amount * multiplier.numerator,
        multiplier.denominator,
      );

      const rounded = Rational.toBigDecimal(rational, { scale: 0, mode: roundingMode });

      return createMoney(self.currency, rounded.value, self.scale);
    });
  },
);

export const negate = <C extends string>(money: Money<C>): Money<C> =>
  createMoney(money.currency, -money.amount, money.scale);

export const abs = <C extends string>(money: Money<C>): Money<C> =>
  money.amount < 0n ? negate(money) : money;

export const equal: {
  <C extends string>(that: Money<C>): (self: Money<C>) => boolean;
  <C extends string>(self: Money<C>, that: Money<C>): boolean;
} = dual(2, <C extends string>(self: Money<C>, that: Money<C>): boolean =>
  equalParts(self.currency, self.amount, self.scale, that),
);

export const compare: {
  <C extends string>(
    that: Money<C>,
  ): (self: Money<C>) => Effect.Effect<Ordering, CurrencyMismatchError>;
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<Ordering, CurrencyMismatchError>;
} = dual(
  2,
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<Ordering, CurrencyMismatchError> => {
    if (!Equal.equals(self.currency, that.currency)) {
      return Effect.fail(mismatch(self, that));
    }

    return Effect.succeed(compareNormalized(self, that));
  },
);

const compareWith = <C extends string>(
  self: Money<C>,
  that: Money<C>,
  predicate: (ordering: Ordering) => boolean,
): Effect.Effect<boolean, CurrencyMismatchError> => Effect.map(compare(self, that), predicate);

export const lessThan: {
  <C extends string>(
    that: Money<C>,
  ): (self: Money<C>) => Effect.Effect<boolean, CurrencyMismatchError>;
  <C extends string>(self: Money<C>, that: Money<C>): Effect.Effect<boolean, CurrencyMismatchError>;
} = dual(
  2,
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<boolean, CurrencyMismatchError> =>
    compareWith(self, that, (ordering) => ordering === -1),
);

export const lessThanOrEqual: {
  <C extends string>(
    that: Money<C>,
  ): (self: Money<C>) => Effect.Effect<boolean, CurrencyMismatchError>;
  <C extends string>(self: Money<C>, that: Money<C>): Effect.Effect<boolean, CurrencyMismatchError>;
} = dual(
  2,
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<boolean, CurrencyMismatchError> =>
    compareWith(self, that, (ordering) => ordering <= 0),
);

export const greaterThan: {
  <C extends string>(
    that: Money<C>,
  ): (self: Money<C>) => Effect.Effect<boolean, CurrencyMismatchError>;
  <C extends string>(self: Money<C>, that: Money<C>): Effect.Effect<boolean, CurrencyMismatchError>;
} = dual(
  2,
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<boolean, CurrencyMismatchError> =>
    compareWith(self, that, (ordering) => ordering === 1),
);

export const greaterThanOrEqual: {
  <C extends string>(
    that: Money<C>,
  ): (self: Money<C>) => Effect.Effect<boolean, CurrencyMismatchError>;
  <C extends string>(self: Money<C>, that: Money<C>): Effect.Effect<boolean, CurrencyMismatchError>;
} = dual(
  2,
  <C extends string>(
    self: Money<C>,
    that: Money<C>,
  ): Effect.Effect<boolean, CurrencyMismatchError> =>
    compareWith(self, that, (ordering) => ordering >= 0),
);

export const isZero = <C extends string>(money: Money<C>): boolean => money.amount === 0n;

export const isPositive = <C extends string>(money: Money<C>): boolean => money.amount > 0n;

export const isNegative = <C extends string>(money: Money<C>): boolean => money.amount < 0n;

export const hasSubUnits = <C extends string>(money: Money<C>): boolean => {
  const divisor = money.currency.base ** BigInt(money.scale);

  return money.amount % divisor !== 0n;
};

export const haveSameCurrency = <C extends string>(
  moneys: readonly [Money<C>, ...ReadonlyArray<Money<C>>],
): boolean => {
  const [first, ...rest] = moneys;

  return Array.every(rest, (money) => Equal.equals(first.currency, money.currency));
};

const selectExtreme = <C extends string>(
  moneys: readonly [Money<C>, ...ReadonlyArray<Money<C>>],
  choose: (current: bigint, candidate: bigint) => bigint,
): Effect.Effect<Money<C>, CurrencyMismatchError> => {
  const [first, ...rest] = moneys;

  for (const current of rest) {
    if (!Equal.equals(first.currency, current.currency)) {
      return Effect.fail(
        CurrencyMismatchError.make({
          expected: first.currency.code,
          actual: current.currency.code,
        }),
      );
    }
  }

  let maxScale = first.scale;

  for (const current of rest) {
    if (current.scale > maxScale) {
      maxScale = current.scale;
    }
  }

  const [firstAmount, ...restAmounts] = Array.map(
    moneys,
    (money) => scaleUpTo(money, maxScale).amount,
  );

  let selected = firstAmount;

  for (const candidate of restAmounts) {
    selected = choose(selected, candidate);
  }

  return Effect.succeed(createMoney(first.currency, selected, maxScale));
};

export const minimum = <C extends string>(
  moneys: readonly [Money<C>, ...ReadonlyArray<Money<C>>],
): Effect.Effect<Money<C>, CurrencyMismatchError> =>
  selectExtreme(moneys, (current, candidate) => (candidate < current ? candidate : current));

export const maximum = <C extends string>(
  moneys: readonly [Money<C>, ...ReadonlyArray<Money<C>>],
): Effect.Effect<Money<C>, CurrencyMismatchError> =>
  selectExtreme(moneys, (current, candidate) => (candidate > current ? candidate : current));

export const Order: OrderApi.Order<Money<string>> = OrderApi.make((self, that) => {
  if (!Equal.equals(self.currency, that.currency)) {
    return compareCurrencies(self.currency, that.currency);
  }

  return compareNormalized(self, that);
});

export const Combiner: CombinerApi.Combiner<Money<string>> = CombinerApi.make((self, that) => {
  if (!Equal.equals(self.currency, that.currency)) {
    throw mismatch(self, that);
  }

  const scale = Math.max(self.scale, that.scale);
  const left = scaleUpTo(self, scale);
  const right = scaleUpTo(that, scale);

  return createMoney(self.currency, left.amount + right.amount, scale);
});

export const toDecimal = <C extends string>(
  money: Money<C>,
): Effect.Effect<string, InvalidAmountError> => {
  if (money.currency.base !== 10n) {
    return Effect.fail(InvalidAmountError.make({ amount: money.amount.toString() }));
  }

  const negative = money.amount < 0n;
  const absolute = negative ? -money.amount : money.amount;
  const divisor = 10n ** BigInt(money.scale);
  const whole = absolute / divisor;
  const fractional = absolute % divisor;
  const sign = negative ? "-" : "";

  if (money.scale === 0) {
    return Effect.succeed(`${sign}${whole}`);
  }

  const padded = Str.padStart(fractional.toString(), money.scale, "0");

  return Effect.succeed(`${sign}${whole}.${padded}`);
};

export const toUnits = <C extends string>(money: Money<C>): ReadonlyArray<bigint> => {
  const divisor = money.currency.base ** BigInt(money.scale);

  return [money.amount / divisor, money.amount % divisor];
};

export const toSnapshot = <C extends string>(money: Money<C>): MoneySnapshot<C> => ({
  amount: money.amount,
  currency: money.currency,
  scale: money.scale,
});

const MoneyEncodedSchema = SchemaApi.Struct({
  amount: SchemaApi.BigInt,
  currency: Currency.Schema,
  scale: SchemaApi.Int.check(SchemaApi.isGreaterThanOrEqualTo(0)),
});

const MoneyValueSchema = SchemaApi.declare(isMoney);

export const Schema = MoneyEncodedSchema.pipe(
  SchemaApi.decodeTo(MoneyValueSchema, {
    decode: SchemaGetter.transform((fields): Money<string> =>
      createMoney(fields.currency, fields.amount, fields.scale),
    ),
    encode: SchemaGetter.transform((money: Money<string>) => ({
      amount: money.amount,
      currency: money.currency,
      scale: money.scale,
    })),
  }),
);
