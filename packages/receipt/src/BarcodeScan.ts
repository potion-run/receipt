// SAFETY: @effect-diagnostics unstableApiUsage:off apiStabilityLeak:off - effect/Rational is pinned by the workspace catalog for exact unit arithmetic
import * as Arr from "effect/Array";
import * as BigDecimal from "effect/BigDecimal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Rational from "effect/Rational";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as Str from "effect/String";
import * as CheckDigit from "./barcode/CheckDigit.ts";
import type { BarcodeError } from "./barcode/Error.ts";
import {
  InvalidBarcodeDataError,
  InvalidCheckDigitError,
  InvalidGs1DataError,
} from "./barcode/Error.ts";
import * as Gs1 from "./barcode/Gs1.ts";
import { InvalidPricingStateError } from "./Error.ts";
import * as Model from "./Model.ts";
import type { Currency } from "./money/Currency.ts";
import type { InvalidAmountError, InvalidScaleError } from "./money/Error.ts";
import * as Money from "./money/Money.ts";
import * as Count from "./units/Count.ts";
import * as Mass from "./units/Mass.ts";
import * as Quantity from "./units/Quantity.ts";
import * as Unit from "./units/Unit.ts";

export type BarcodeScanError =
  | BarcodeError
  | InvalidPricingStateError
  | InvalidScaleError
  | InvalidAmountError;

export type Gs1CommerceError =
  | InvalidGs1DataError
  | InvalidPricingStateError
  | InvalidScaleError
  | InvalidAmountError;

const digitsPattern = /^[0-9]+$/u;

const fourDigitsPattern = /^[0-9]{4}$/u;

const yymmddPattern = /^[0-9]{6}$/u;

const weightPrefixComputeTables: ReadonlyArray<ReadonlyArray<number>> = [
  [0, 2, 4, 6, 8, 9, 1, 3, 5, 7],
  [0, 3, 6, 9, 2, 5, 8, 1, 4, 7],
  [0, 5, 9, 4, 8, 3, 7, 2, 6, 1],
];

const invalidBarcode = (symbology: string, reason: string): InvalidBarcodeDataError =>
  InvalidBarcodeDataError.make({ symbology, reason });

const invalidPricing = (field: string, reason: string): InvalidPricingStateError =>
  InvalidPricingStateError.make({ field, reason });

const invalidGs1 = (reason: string, ai?: string): InvalidGs1DataError =>
  ai === undefined
    ? InvalidGs1DataError.make({ reason })
    : InvalidGs1DataError.make({ reason, ai });

const digitAt = (value: string, index: number): number =>
  Number.parseInt(Str.slice(value, index, index + 1), 10);

const tableWeight = (tableIndex: number, digit: number): number => {
  const table = weightPrefixComputeTables[tableIndex];

  return table?.[digit] ?? 0;
};

export const computeUpcPriceCheckDigit = (fourDigits: string): string => {
  if (!fourDigitsPattern.test(fourDigits)) {
    return "";
  }

  const sum =
    tableWeight(0, digitAt(fourDigits, 0)) +
    tableWeight(0, digitAt(fourDigits, 1)) +
    tableWeight(1, digitAt(fourDigits, 2)) +
    tableWeight(2, digitAt(fourDigits, 3));

  return String(((sum % 10) * 3) % 10);
};

const validateGtinCheckDigit = (
  value: string,
  symbology: string,
): Effect.Effect<void, InvalidCheckDigitError> => {
  if (CheckDigit.verifyGtinCheckDigit(value)) {
    return Effect.void;
  }

  const expected = CheckDigit.computeGtinCheckDigit(Str.slice(value, 0, -1));
  const actual = Str.slice(value, -1);

  return Effect.fail(InvalidCheckDigitError.make({ symbology, expected, actual }));
};

export interface ParseUpcVariablePriceOptions {
  readonly hasPriceCheckDigit?: boolean;
}

export interface UpcVariablePrice<C extends string = string> {
  readonly barcode: string;
  readonly plu: string;
  readonly price: Money.Money<C>;
  readonly priceDigits: string;
  readonly priceCheckDigit?: string;
  readonly gtinCheckDigit: string;
}

export const parseUpcVariablePrice = <C extends string>(
  barcode: string,
  currency: Currency<C>,
  options?: ParseUpcVariablePriceOptions,
): Effect.Effect<UpcVariablePrice<C>, BarcodeError | InvalidScaleError> =>
  Effect.gen(function* () {
    if (barcode.length !== 12 || !digitsPattern.test(barcode)) {
      return yield* invalidBarcode("upca", "UPC-A random-weight requires 12 digits");
    }

    if (Str.slice(barcode, 0, 1) !== "2") {
      return yield* invalidBarcode("upca", "UPC-A random-weight requires prefix 2");
    }

    yield* validateGtinCheckDigit(barcode, "upca");

    const hasPriceCheckDigit = options?.hasPriceCheckDigit ?? true;
    const plu = Str.slice(barcode, 1, 6);
    const gtinCheckDigit = Str.slice(barcode, 11, 12);

    if (!hasPriceCheckDigit) {
      const priceDigits = Str.slice(barcode, 6, 11);
      const price = yield* Money.fromMinorUnits(currency, BigInt(priceDigits));

      return { barcode, plu, price, priceDigits, gtinCheckDigit };
    }

    const priceCheckDigit = Str.slice(barcode, 6, 7);
    const priceDigits = Str.slice(barcode, 7, 11);
    const expectedPriceCheckDigit = computeUpcPriceCheckDigit(priceDigits);

    if (expectedPriceCheckDigit !== priceCheckDigit) {
      return yield* InvalidCheckDigitError.make({
        symbology: "upca",
        expected: expectedPriceCheckDigit,
        actual: priceCheckDigit,
      });
    }

    const price = yield* Money.fromMinorUnits(currency, BigInt(priceDigits));

    return { barcode, plu, price, priceDigits, priceCheckDigit, gtinCheckDigit };
  });

export const Ean13VariableKind = Schema.Literals([
  "weight-grams",
  "weight-kilograms",
  "price-minor-units",
]);

export type Ean13VariableKind = typeof Ean13VariableKind.Type;

export class Ean13VariableTemplate extends Schema.Class<
  Ean13VariableTemplate,
  { readonly brand: unique symbol }
>("Ean13VariableTemplate")({
  name: Schema.String,
  prefixes: Schema.Array(Schema.String.check(Schema.isPattern(/^[0-9]{2}$/u))),
  kind: Ean13VariableKind,
  decimals: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  internalCheckDigit: Schema.optionalKey(Schema.Boolean),
}) {}

const variablePrefixes: ReadonlyArray<string> = [
  "02",
  "20",
  "21",
  "22",
  "23",
  "24",
  "25",
  "26",
  "27",
  "28",
  "29",
];

export const weightGrams: Ean13VariableTemplate = Ean13VariableTemplate.make({
  name: "weightGrams",
  prefixes: variablePrefixes,
  kind: "weight-grams",
});

export const weightKilograms: Ean13VariableTemplate = Ean13VariableTemplate.make({
  name: "weightKilograms",
  prefixes: variablePrefixes,
  kind: "weight-kilograms",
  decimals: 3,
});

export const priceMinorUnits: Ean13VariableTemplate = Ean13VariableTemplate.make({
  name: "priceMinorUnits",
  prefixes: variablePrefixes,
  kind: "price-minor-units",
});

export interface Ean13VariableResult<C extends string = string> {
  readonly barcode: string;
  readonly prefix: string;
  readonly plu: string;
  readonly kind: Ean13VariableKind;
  readonly template: Ean13VariableTemplate;
  readonly rawValue: string;
  readonly dataDigits: string;
  readonly gtinCheckDigit: string;
  readonly internalCheckDigit?: string;
  readonly mass?: Quantity.Quantity<"Mass">;
  readonly price?: Money.Money<C>;
}

interface ResolvedInternalCheckDigit {
  readonly dataDigits: string;
  readonly internalCheckDigit?: string;
}

const resolveInternalCheckDigit = (
  template: Ean13VariableTemplate,
  payload: string,
): Effect.Effect<ResolvedInternalCheckDigit, InvalidCheckDigitError> => {
  if (template.internalCheckDigit !== true) {
    return Effect.succeed({ dataDigits: payload });
  }

  const dataDigits = Str.slice(payload, 0, 4);
  const actual = Str.slice(payload, 4, 5);
  const expected = computeUpcPriceCheckDigit(dataDigits);

  if (expected !== actual) {
    return Effect.fail(InvalidCheckDigitError.make({ symbology: "ean13", expected, actual }));
  }

  return Effect.succeed({ dataDigits, internalCheckDigit: actual });
};

const resolveTemplateDecimals = (
  template: Ean13VariableTemplate,
  fallback: number,
): Effect.Effect<number, InvalidPricingStateError> => {
  const decimals = template.decimals ?? fallback;

  if (!Number.isSafeInteger(decimals) || decimals < 0) {
    return Effect.fail(invalidPricing("decimals", "template decimals must be non-negative"));
  }

  return Effect.succeed(decimals);
};

const resolveEan13Mass = (
  template: Ean13VariableTemplate,
  dataDigits: string,
): Effect.Effect<Quantity.Quantity<"Mass">, InvalidPricingStateError> =>
  Effect.gen(function* () {
    const fallbackDecimals = template.kind === "weight-kilograms" ? 3 : 0;
    const decimals = yield* resolveTemplateDecimals(template, fallbackDecimals);
    const numerator = BigInt(dataDigits);
    const denominator = 10n ** BigInt(decimals);
    const value = Rational.makeUnsafe(numerator, denominator);

    return template.kind === "weight-kilograms" ? Mass.kg(value) : Mass.g(value);
  });

export const parseEan13Variable = <C extends string = string>(
  barcode: string,
  template: Ean13VariableTemplate,
  currency?: Currency<C>,
): Effect.Effect<Ean13VariableResult<C>, BarcodeScanError> =>
  Effect.gen(function* () {
    if (barcode.length !== 13 || !digitsPattern.test(barcode)) {
      return yield* invalidBarcode("ean13", "EAN-13 variable barcode requires 13 digits");
    }

    yield* validateGtinCheckDigit(barcode, "ean13");

    const prefix = Str.slice(barcode, 0, 2);

    if (!Arr.contains(template.prefixes, prefix)) {
      return yield* invalidBarcode(
        "ean13",
        `prefix ${prefix} is not enabled for template ${template.name}`,
      );
    }

    const plu = Str.slice(barcode, 2, 7);
    const payload = Str.slice(barcode, 7, 12);
    const gtinCheckDigit = Str.slice(barcode, 12, 13);
    const internal = yield* resolveInternalCheckDigit(template, payload);

    const internalCheckDigitProps =
      internal.internalCheckDigit === undefined
        ? {}
        : { internalCheckDigit: internal.internalCheckDigit };

    const base: Ean13VariableResult<C> = {
      barcode,
      prefix,
      plu,
      kind: template.kind,
      template,
      rawValue: payload,
      dataDigits: internal.dataDigits,
      gtinCheckDigit,
      ...internalCheckDigitProps,
    };

    if (template.kind === "price-minor-units") {
      if (currency === undefined) {
        return yield* invalidPricing(
          "currency",
          "price-embedded EAN-13 barcode requires a currency",
        );
      }

      const price = yield* Money.fromMinorUnits(currency, BigInt(internal.dataDigits));

      return { ...base, price };
    }

    const mass = yield* resolveEan13Mass(template, internal.dataDigits);

    return { ...base, mass };
  });

export interface ParseGs1DateOptions {
  readonly referenceYear?: number;
}

const isLeapYear = (year: number): boolean =>
  year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

const daysInMonth = (year: number, month: number): number => {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
};

const resolveGs1Year = (twoDigitYear: number, referenceYear: number): number => {
  const century = Math.floor(referenceYear / 100) * 100;
  const candidate = century + twoDigitYear;

  if (candidate < referenceYear - 49) {
    return candidate + 100;
  }

  if (candidate > referenceYear + 50) {
    return candidate - 100;
  }

  return candidate;
};

const parseGs1DateWithReference = (
  yymmdd: string,
  referenceYear: number,
): Effect.Effect<DateTime.Utc, InvalidGs1DataError> => {
  if (!yymmddPattern.test(yymmdd)) {
    return Effect.fail(invalidGs1("GS1 date must be six YYMMDD digits"));
  }

  const twoDigitYear = digitAt(yymmdd, 0) * 10 + digitAt(yymmdd, 1);
  const month = digitAt(yymmdd, 2) * 10 + digitAt(yymmdd, 3);
  const day = digitAt(yymmdd, 4) * 10 + digitAt(yymmdd, 5);

  if (month < 1 || month > 12) {
    return Effect.fail(invalidGs1("GS1 date month must be between 01 and 12"));
  }

  const year = resolveGs1Year(twoDigitYear, referenceYear);
  const lastDay = daysInMonth(year, month);

  if (day < 0 || day > lastDay) {
    return Effect.fail(invalidGs1("GS1 date day is outside the calendar month"));
  }

  const resolvedDay = day === 0 ? lastDay : day;
  const dateTime = DateTime.make({ year, month, day: resolvedDay });

  if (Option.isNone(dateTime)) {
    return Effect.fail(invalidGs1("GS1 date is not a valid calendar date"));
  }

  return Effect.succeed(dateTime.value);
};

const resolveReferenceYear = (referenceYear?: number): Effect.Effect<number, never, never> =>
  referenceYear === undefined
    ? Effect.map(DateTime.now, (now) => DateTime.toPartsUtc(now).year)
    : Effect.succeed(referenceYear);

export const parseGs1Date = (
  yymmdd: string,
  options?: ParseGs1DateOptions,
): Effect.Effect<DateTime.Utc, InvalidGs1DataError> =>
  Effect.gen(function* () {
    const referenceYear = yield* resolveReferenceYear(options?.referenceYear);

    return yield* parseGs1DateWithReference(yymmdd, referenceYear);
  });

const isMassQuantity = (value: unknown): value is Quantity.Quantity<"Mass"> =>
  Quantity.isQuantity(value) && value.dimension === "Mass";

const MassQuantityEncoded = Schema.Struct({
  unit: Unit.Schema,
  value: Schema.Struct({
    numerator: Schema.BigInt,
    denominator: Schema.BigInt.check(Schema.isGreaterThanOrEqualToBigInt(1n)),
  }),
});

const MassQuantitySchema = MassQuantityEncoded.pipe(
  Schema.decodeTo(Schema.declare(isMassQuantity), {
    decode: SchemaGetter.transform((fields): Quantity.Quantity<"Mass"> => {
      const unit = Unit.make("Mass", fields.unit.symbol, fields.unit.factor);

      return Quantity.make(
        unit,
        Rational.makeUnsafe(fields.value.numerator, fields.value.denominator),
      );
    }),
    encode: SchemaGetter.transform((quantity: Quantity.Quantity<"Mass">) => ({
      unit: quantity.unit,
      value: {
        numerator: quantity.value.numerator,
        denominator: quantity.value.denominator,
      },
    })),
  }),
);

export class Gs1TradeItem extends Schema.Class<Gs1TradeItem, { readonly brand: unique symbol }>(
  "Gs1TradeItem",
)({
  gtin: Schema.optionalKey(Schema.String),
  batch: Schema.optionalKey(Schema.String),
  serial: Schema.optionalKey(Schema.String),
  expiryDate: Schema.optionalKey(Schema.DateTimeUtc),
  productionDate: Schema.optionalKey(Schema.DateTimeUtc),
  bestBeforeDate: Schema.optionalKey(Schema.DateTimeUtc),
  netWeight: Schema.optionalKey(MassQuantitySchema),
  price: Schema.optionalKey(Money.Schema),
  count: Schema.optionalKey(Schema.Int),
  raw: Gs1.Gs1Message,
}) {}

interface TradeItemFields {
  readonly gtin?: string;
  readonly batch?: string;
  readonly serial?: string;
  readonly expiryDate?: DateTime.Utc;
  readonly productionDate?: DateTime.Utc;
  readonly bestBeforeDate?: DateTime.Utc;
  readonly netWeight?: Quantity.Quantity<"Mass">;
  readonly price?: Money.Money<string>;
  readonly count?: number;
}

export interface FromGs1MessageOptions<C extends string = string> {
  readonly currency?: Currency<C>;
  readonly referenceYear?: number;
}

interface ResolvedGs1Context {
  readonly currency?: Currency<string>;
  readonly referenceYear: number;
}

const applyGtinElement = (
  fields: TradeItemFields,
  element: Gs1.Gs1Element,
): Effect.Effect<TradeItemFields, InvalidGs1DataError> => {
  if (!digitsPattern.test(element.value) || !CheckDigit.verifyGtinCheckDigit(element.value)) {
    return Effect.fail(invalidGs1("invalid GTIN check digit", element.ai));
  }

  if (fields.gtin !== undefined && fields.gtin !== element.value) {
    return Effect.fail(invalidGs1("multiple GTIN application identifiers", element.ai));
  }

  return Effect.succeed({ ...fields, gtin: element.value });
};

const applyTextField = (
  fields: TradeItemFields,
  key: "batch" | "serial",
  element: Gs1.Gs1Element,
): Effect.Effect<TradeItemFields, InvalidGs1DataError> => {
  if (key === "batch") {
    if (fields.batch !== undefined) {
      return Effect.fail(invalidGs1("duplicate batch application identifier", element.ai));
    }

    return Effect.succeed({ ...fields, batch: element.value });
  }

  if (fields.serial !== undefined) {
    return Effect.fail(invalidGs1("duplicate serial application identifier", element.ai));
  }

  return Effect.succeed({ ...fields, serial: element.value });
};

const applyDateElement = (
  fields: TradeItemFields,
  element: Gs1.Gs1Element,
  referenceYear: number,
): Effect.Effect<TradeItemFields, Gs1CommerceError> =>
  Effect.flatMap(parseGs1DateWithReference(element.value, referenceYear), (date) => {
    if (element.ai === "17") {
      if (fields.expiryDate !== undefined) {
        return Effect.fail(invalidGs1("duplicate expiry date application identifier", element.ai));
      }

      return Effect.succeed<TradeItemFields>({ ...fields, expiryDate: date });
    }

    if (element.ai === "11") {
      if (fields.productionDate !== undefined) {
        return Effect.fail(
          invalidGs1("duplicate production date application identifier", element.ai),
        );
      }

      return Effect.succeed<TradeItemFields>({ ...fields, productionDate: date });
    }

    if (fields.bestBeforeDate !== undefined) {
      return Effect.fail(
        invalidGs1("duplicate best-before date application identifier", element.ai),
      );
    }

    return Effect.succeed<TradeItemFields>({ ...fields, bestBeforeDate: date });
  });

const decimalPlacesMatch = (element: Gs1.Gs1Element, expected: number): boolean =>
  element.decimalPlaces === undefined || element.decimalPlaces === expected;

const parseNumericValue = (element: Gs1.Gs1Element): Effect.Effect<bigint, InvalidGs1DataError> =>
  digitsPattern.test(element.value)
    ? Effect.succeed(BigInt(element.value))
    : Effect.fail(invalidGs1("GS1 numeric value must contain only digits", element.ai));

const applyWeightElement = (
  fields: TradeItemFields,
  element: Gs1.Gs1Element,
): Effect.Effect<TradeItemFields, InvalidGs1DataError> => {
  const places = digitAt(element.ai, 3);

  if (!decimalPlacesMatch(element, places)) {
    return Effect.fail(
      invalidGs1("weight decimal places do not match application identifier", element.ai),
    );
  }

  if (fields.netWeight !== undefined) {
    return Effect.fail(invalidGs1("multiple net weight application identifiers", element.ai));
  }

  return Effect.map(parseNumericValue(element), (amount) => {
    const rational = Rational.makeUnsafe(amount, 10n ** BigInt(places));
    const weight = Str.startsWith(element.ai, "310") ? Mass.kg(rational) : Mass.lb(rational);

    return { ...fields, netWeight: weight };
  });
};

const applyAmountElement = (
  fields: TradeItemFields,
  element: Gs1.Gs1Element,
  currency?: Currency<string>,
): Effect.Effect<TradeItemFields, Gs1CommerceError> => {
  const places = digitAt(element.ai, 3);

  if (!decimalPlacesMatch(element, places)) {
    return Effect.fail(
      invalidGs1("amount decimal places do not match application identifier", element.ai),
    );
  }

  if (fields.price !== undefined) {
    return Effect.fail(invalidGs1("multiple amount payable application identifiers", element.ai));
  }

  if (currency === undefined) {
    return Effect.fail(invalidPricing("currency", "GS1 amount payable requires a currency option"));
  }

  return Effect.gen(function* () {
    const amount = yield* parseNumericValue(element);
    const price = yield* Money.fromBigDecimal(currency, BigDecimal.make(amount, places));

    return { ...fields, price };
  });
};

const applyCountElement = (
  fields: TradeItemFields,
  element: Gs1.Gs1Element,
): Effect.Effect<TradeItemFields, InvalidGs1DataError> => {
  if (!digitsPattern.test(element.value) || element.value.length > 8) {
    return Effect.fail(invalidGs1("count value must contain at most eight digits", element.ai));
  }

  if (fields.count !== undefined) {
    return Effect.fail(invalidGs1("multiple count application identifiers", element.ai));
  }

  return Effect.succeed({ ...fields, count: Number.parseInt(element.value, 10) });
};

const isDateAi = (ai: string): boolean => ai === "11" || ai === "15" || ai === "17";

const isWeightAi = (ai: string): boolean => /^3(10|20)[0-5]$/u.test(ai);

const isAmountAi = (ai: string): boolean => /^392[0-3]$/u.test(ai);

const applyGs1Element = (
  fields: TradeItemFields,
  element: Gs1.Gs1Element,
  context: ResolvedGs1Context,
): Effect.Effect<TradeItemFields, Gs1CommerceError> => {
  const ai = element.ai;

  if (ai === "01" || ai === "02") {
    return applyGtinElement(fields, element);
  }

  if (ai === "10") {
    return applyTextField(fields, "batch", element);
  }

  if (ai === "21") {
    return applyTextField(fields, "serial", element);
  }

  if (isDateAi(ai)) {
    return applyDateElement(fields, element, context.referenceYear);
  }

  if (isWeightAi(ai)) {
    return applyWeightElement(fields, element);
  }

  if (isAmountAi(ai)) {
    return applyAmountElement(fields, element, context.currency);
  }

  if (ai === "30" || ai === "37") {
    return applyCountElement(fields, element);
  }

  return Effect.succeed(fields);
};

export const fromGs1Message = <C extends string = string>(
  message: Gs1.Gs1Message,
  options?: FromGs1MessageOptions<C>,
): Effect.Effect<Gs1TradeItem, Gs1CommerceError> =>
  Effect.gen(function* () {
    const referenceYear = yield* resolveReferenceYear(options?.referenceYear);
    const currencyProps = options?.currency === undefined ? {} : { currency: options.currency };

    const context: ResolvedGs1Context = {
      ...currencyProps,
      referenceYear,
    };

    const fields = yield* Effect.reduce(
      message.elements,
      (): TradeItemFields => ({}),
      (accumulator, element) => applyGs1Element(accumulator, element, context),
    );

    return Gs1TradeItem.make({ ...fields, raw: message });
  });

export const TarePolicySchema = Schema.Literals(["fail", "clamp-zero"]);

export type TarePolicy = typeof TarePolicySchema.Type;

export interface ApplyTareOptions {
  readonly policy?: TarePolicy;
}

export const applyTare = (
  grossWeight: Quantity.Quantity<"Mass">,
  tareWeight: Quantity.Quantity<"Mass">,
  options?: ApplyTareOptions,
): Effect.Effect<Quantity.Quantity<"Mass">, InvalidPricingStateError> => {
  const policy = options?.policy ?? "fail";

  if (Quantity.compare(tareWeight, grossWeight) > 0) {
    if (policy === "clamp-zero") {
      return Effect.succeed(Quantity.zero(grossWeight.unit));
    }

    return Effect.fail(invalidPricing("tareWeight", "tare weight exceeds gross weight"));
  }

  return Effect.succeed(Quantity.subtract(grossWeight, tareWeight));
};

export interface TradeItemLineOptions<C extends string = string> {
  readonly id: string;
  readonly name: string;
  readonly unitPrice: Money.Money<C>;
  readonly sku?: string;
  readonly tareWeight?: Quantity.Quantity<"Mass">;
  readonly tarePolicy?: TarePolicy;
}

const resolveTradeItemQuantity = (
  item: Gs1TradeItem,
  options: TradeItemLineOptions<string>,
): Effect.Effect<Quantity.QuantityValue<string>, InvalidPricingStateError> => {
  if (item.netWeight === undefined) {
    if (options.tareWeight !== undefined) {
      return Effect.fail(invalidPricing("netWeight", "tare deduction requires a GS1 net weight"));
    }

    if (item.count === undefined) {
      return Effect.fail(invalidPricing("quantity", "GS1 trade item has no weight or count"));
    }

    return Effect.succeed(Count.each(item.count));
  }

  if (options.tareWeight === undefined) {
    return Effect.succeed(item.netWeight);
  }

  if (options.tarePolicy === undefined) {
    return applyTare(item.netWeight, options.tareWeight);
  }

  return applyTare(item.netWeight, options.tareWeight, { policy: options.tarePolicy });
};

export const toLineItem = <C extends string>(
  item: Gs1TradeItem,
  options: TradeItemLineOptions<C>,
): Effect.Effect<Model.LineItem, InvalidPricingStateError> =>
  Effect.gen(function* () {
    const quantity = yield* resolveTradeItemQuantity(item, options);

    if (options.sku === undefined) {
      return Model.LineItem.make({
        id: options.id,
        name: options.name,
        quantity,
        unitPrice: options.unitPrice,
        modifiers: [],
      });
    }

    return Model.LineItem.make({
      id: options.id,
      sku: options.sku,
      name: options.name,
      quantity,
      unitPrice: options.unitPrice,
      modifiers: [],
    });
  });
