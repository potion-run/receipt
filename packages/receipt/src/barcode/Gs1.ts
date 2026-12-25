import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as CheckDigit from "./CheckDigit.ts";
import * as Code128 from "./Code128.ts";
import type { BarcodeError } from "./Error.ts";
import { InvalidCheckDigitError, InvalidGs1DataError } from "./Error.ts";
import type { BitRun } from "./Model.ts";

export class Gs1Element extends Schema.Class<Gs1Element, { readonly brand: unique symbol }>(
  "Gs1Element",
)({
  ai: Schema.String,
  value: Schema.String,
  decimalPlaces: Schema.optionalKey(Schema.Int),
}) {}

export class Gs1Message extends Schema.Class<Gs1Message, { readonly brand: unique symbol }>(
  "Gs1Message",
)({
  elements: Schema.Array(Gs1Element),
}) {}

export interface FormatElementStringOptions {
  readonly separator?: string;
}

type Gs1Constraint = "digits" | "date" | "text" | "gtin";

interface Gs1AiDefinition {
  readonly ai: string;
  readonly variable: boolean;
  readonly minLength: number;
  readonly maxLength: number;
  readonly constraint: Gs1Constraint;
  readonly decimalPlaces?: number;
}

interface ValueReadSuccess {
  readonly ok: true;
  readonly value: string;
  readonly nextIndex: number;
}

interface ValueReadFailure {
  readonly ok: false;
  readonly error: BarcodeError;
}

type ValueReadResult = ValueReadSuccess | ValueReadFailure;

const fixed = (ai: string, length: number, constraint: Gs1Constraint): Gs1AiDefinition => ({
  ai,
  variable: false,
  minLength: length,
  maxLength: length,
  constraint,
});

const fixedDecimal = (ai: string, decimalPlaces: number): Gs1AiDefinition => ({
  ai,
  variable: false,
  minLength: 6,
  maxLength: 6,
  constraint: "digits",
  decimalPlaces,
});

const variable = (
  ai: string,
  minLength: number,
  maxLength: number,
  constraint: Gs1Constraint,
): Gs1AiDefinition => ({
  ai,
  variable: true,
  minLength,
  maxLength,
  constraint,
});

const variableDecimal = (ai: string, decimalPlaces: number): Gs1AiDefinition => ({
  ai,
  variable: true,
  minLength: 1,
  maxLength: 15,
  constraint: "digits",
  decimalPlaces,
});

const weightDecimalPlaces: ReadonlyArray<number> = [0, 1, 2, 3, 4, 5];

const amountDecimalPlaces: ReadonlyArray<number> = [0, 1, 2, 3];

const baseAiDefinitions: ReadonlyArray<Gs1AiDefinition> = [
  fixed("00", 18, "gtin"),
  fixed("01", 14, "gtin"),
  fixed("02", 14, "gtin"),
  fixed("11", 6, "date"),
  fixed("13", 6, "date"),
  fixed("15", 6, "date"),
  fixed("17", 6, "date"),
  variable("10", 1, 20, "text"),
  variable("21", 1, 20, "text"),
  variable("30", 1, 8, "digits"),
  variable("37", 1, 8, "digits"),
];

const decimalAiDefinitions: ReadonlyArray<Gs1AiDefinition> = [
  ...Arr.map(weightDecimalPlaces, (places) => fixedDecimal(`310${places}`, places)),
  ...Arr.map(weightDecimalPlaces, (places) => fixedDecimal(`320${places}`, places)),
  ...Arr.map(amountDecimalPlaces, (places) => variableDecimal(`392${places}`, places)),
];

const allAiDefinitions: ReadonlyArray<Gs1AiDefinition> = [
  ...baseAiDefinitions,
  ...decimalAiDefinitions,
];

const toDefinitionEntry = (definition: Gs1AiDefinition): readonly [string, Gs1AiDefinition] => [
  definition.ai,
  definition,
];

const aiDefinitions: ReadonlyMap<string, Gs1AiDefinition> = new Map(
  Arr.map(allAiDefinitions, toDefinitionEntry),
);

const digitsPattern = /^[0-9]+$/u;

const datePattern = /^[0-9]{6}$/u;

const textPattern = /^[\x21-\x27\x2A-\x7E]+$/u;

const hexPattern = /^[0-9A-Fa-f]$/u;

const separatorChars: ReadonlyArray<string> = ["\x1D", "\u00CF"];

const symbologyIdentifiers: ReadonlyArray<string> = ["]C1", "]d2", "]Q3"];

const primaryAis: ReadonlyArray<string> = ["00", "01"];

const isSeparator = (char: string): boolean =>
  char === separatorChars[0] || char === separatorChars[1];

const isPrimaryAi = (ai: string): boolean => ai === primaryAis[0] || ai === primaryAis[1];

const invalidGs1 = (reason: string, ai?: string, position?: number): InvalidGs1DataError => {
  if (ai === undefined) {
    return position === undefined
      ? InvalidGs1DataError.make({ reason })
      : InvalidGs1DataError.make({ reason, position });
  }

  return position === undefined
    ? InvalidGs1DataError.make({ reason, ai })
    : InvalidGs1DataError.make({ reason, ai, position });
};

const stripSymbologyIdentifier = (raw: string): string => {
  for (const identifier of symbologyIdentifiers) {
    if (Str.startsWith(raw, identifier)) {
      return Str.slice(raw, identifier.length);
    }
  }

  return raw;
};

const stripLeadingFnc1 = (value: string): string =>
  isSeparator(Str.slice(value, 0, 1)) ? Str.slice(value, 1) : value;

const isValidDate = (value: string): boolean => {
  if (!datePattern.test(value)) {
    return false;
  }

  const month = Number.parseInt(Str.slice(value, 2, 4), 10);
  const day = Number.parseInt(Str.slice(value, 4, 6), 10);

  return month >= 1 && month <= 12 && day >= 0 && day <= 31;
};

const validateGtin = (ai: string, value: string): Result.Result<void, BarcodeError> => {
  if (!digitsPattern.test(value)) {
    return Result.fail(invalidGs1("value must contain only digits", ai));
  }

  if (CheckDigit.verifyGtinCheckDigit(value)) {
    return Result.succeed(undefined);
  }

  const expected = CheckDigit.computeGtinCheckDigit(Str.slice(value, 0, -1));
  const actual = Str.slice(value, -1);

  return Result.fail(InvalidCheckDigitError.make({ symbology: "gs1", expected, actual }));
};

const validateValue = (
  definition: Gs1AiDefinition,
  value: string,
): Result.Result<void, BarcodeError> => {
  if (value.length < definition.minLength || value.length > definition.maxLength) {
    return Result.fail(
      invalidGs1("value length does not match application identifier", definition.ai),
    );
  }

  switch (definition.constraint) {
    case "date":
      return isValidDate(value)
        ? Result.succeed(undefined)
        : Result.fail(
            invalidGs1("date must be YYMMDD with month 01-12 and day 00-31", definition.ai),
          );
    case "text":
      return textPattern.test(value)
        ? Result.succeed(undefined)
        : Result.fail(invalidGs1("value contains unsupported characters", definition.ai));
    case "digits":
      return digitsPattern.test(value)
        ? Result.succeed(undefined)
        : Result.fail(invalidGs1("value must contain only digits", definition.ai));
    case "gtin":
      return validateGtin(definition.ai, value);
  }
};

const makeElement = (definition: Gs1AiDefinition, value: string): Gs1Element =>
  definition.decimalPlaces === undefined
    ? Gs1Element.make({ ai: definition.ai, value })
    : Gs1Element.make({ ai: definition.ai, value, decimalPlaces: definition.decimalPlaces });

const buildElement = (
  definition: Gs1AiDefinition,
  value: string,
  seen: ReadonlyArray<Gs1Element>,
  position?: number,
): Result.Result<Gs1Element, BarcodeError> => {
  if (Arr.some(seen, (element) => element.ai === definition.ai)) {
    return Result.fail(invalidGs1("duplicate application identifier", definition.ai, position));
  }

  return Result.map(validateValue(definition, value), () => makeElement(definition, value));
};

const validateDecimalPlaces = (
  definition: Gs1AiDefinition,
  element: Gs1Element,
): Option.Option<BarcodeError> => {
  if (element.decimalPlaces === undefined) {
    return Option.none();
  }

  if (
    definition.decimalPlaces === undefined ||
    definition.decimalPlaces !== element.decimalPlaces
  ) {
    return Option.some(
      invalidGs1("decimal places do not match application identifier", definition.ai),
    );
  }

  return Option.none();
};

const validateMessageElements = (
  message: Gs1Message,
): Result.Result<ReadonlyArray<Gs1Element>, BarcodeError> => {
  if (message.elements.length === 0) {
    return Result.fail(invalidGs1("GS1 message must contain at least one element"));
  }

  const validated: Array<Gs1Element> = [];

  for (let index = 0; index < message.elements.length; index += 1) {
    const element = message.elements[index];

    if (element === undefined) {
      continue;
    }

    const definition = aiDefinitions.get(element.ai);

    if (definition === undefined) {
      return Result.fail(invalidGs1("unknown application identifier", element.ai, index));
    }

    const decimalIssue = validateDecimalPlaces(definition, element);

    if (Option.isSome(decimalIssue)) {
      return Result.fail(decimalIssue.value);
    }

    const built = buildElement(definition, element.value, validated);

    if (Result.isFailure(built)) {
      return Result.fail(built.failure);
    }

    validated.push(built.success);
  }

  return Result.succeed(validated);
};

const findDefinition = (text: string): Option.Option<Gs1AiDefinition> => {
  const four = aiDefinitions.get(Str.slice(text, 0, 4));

  if (four !== undefined) {
    return Option.some(four);
  }

  const two = aiDefinitions.get(Str.slice(text, 0, 2));

  return two === undefined ? Option.none() : Option.some(two);
};

const unknownAiLabel = (remaining: string): string =>
  /^(310|320|392)/u.test(remaining) ? Str.slice(remaining, 0, 4) : Str.slice(remaining, 0, 2);

const readFixedValue = (
  input: string,
  start: number,
  definition: Gs1AiDefinition,
): ValueReadResult => {
  const value = Str.slice(input, start, start + definition.maxLength);

  if (value.length !== definition.maxLength) {
    return {
      ok: false,
      error: invalidGs1(
        "truncated fixed-length value",
        definition.ai,
        start - definition.ai.length,
      ),
    };
  }

  return { ok: true, value, nextIndex: start + definition.maxLength };
};

const readVariableValue = (input: string, start: number): ValueReadResult => {
  let cursor = start;

  while (cursor < input.length && !isSeparator(Str.slice(input, cursor, cursor + 1))) {
    cursor += 1;
  }

  return { ok: true, value: Str.slice(input, start, cursor), nextIndex: cursor };
};

const readElementValue = (
  input: string,
  start: number,
  definition: Gs1AiDefinition,
): ValueReadResult =>
  definition.variable ? readVariableValue(input, start) : readFixedValue(input, start, definition);

const parseElementStringResult = (raw: string): Result.Result<Gs1Message, BarcodeError> => {
  const normalized = stripLeadingFnc1(stripSymbologyIdentifier(raw));

  if (normalized.length === 0) {
    return Result.fail(invalidGs1("GS1 element string is empty"));
  }

  const elements: Array<Gs1Element> = [];
  let index = 0;

  while (index < normalized.length) {
    if (isSeparator(Str.slice(normalized, index, index + 1))) {
      index += 1;
      continue;
    }

    const remaining = Str.slice(normalized, index);
    const definitionOption = findDefinition(remaining);

    if (Option.isNone(definitionOption)) {
      return Result.fail(
        invalidGs1("unknown application identifier", unknownAiLabel(remaining), index),
      );
    }

    const definition = definitionOption.value;
    const read = readElementValue(normalized, index + definition.ai.length, definition);

    if (!read.ok) {
      return Result.fail(read.error);
    }

    const built = buildElement(definition, read.value, elements, index);

    if (Result.isFailure(built)) {
      return Result.fail(built.failure);
    }

    elements.push(built.success);
    index = read.nextIndex;
  }

  if (elements.length === 0) {
    return Result.fail(invalidGs1("GS1 element string contains no elements"));
  }

  return Result.succeed(Gs1Message.make({ elements }));
};

const parseHriResult = (hri: string): Result.Result<Gs1Message, BarcodeError> => {
  if (hri.length === 0) {
    return Result.fail(invalidGs1("GS1 HRI string is empty"));
  }

  const elements: Array<Gs1Element> = [];
  let index = 0;

  while (index < hri.length) {
    if (Str.slice(hri, index, index + 1) !== "(") {
      return Result.fail(
        invalidGs1("GS1 HRI segments must start with an opening parenthesis", undefined, index),
      );
    }

    const closeIndexOption = Str.indexOf(hri, ")", index + 1);

    if (Option.isNone(closeIndexOption)) {
      return Result.fail(
        invalidGs1("unterminated application identifier in HRI", undefined, index),
      );
    }

    const closeIndex = closeIndexOption.value;
    const ai = Str.slice(hri, index + 1, closeIndex);
    const definition = aiDefinitions.get(ai);

    if (definition === undefined) {
      return Result.fail(invalidGs1("unknown application identifier", ai, index));
    }

    const nextOpenOption = Str.indexOf(hri, "(", closeIndex + 1);
    const valueEnd = Option.getOrElse(nextOpenOption, () => hri.length);
    const value = Str.slice(hri, closeIndex + 1, valueEnd);
    const built = buildElement(definition, value, elements, index);

    if (Result.isFailure(built)) {
      return Result.fail(built.failure);
    }

    elements.push(built.success);
    index = valueEnd;
  }

  return Result.succeed(Gs1Message.make({ elements }));
};

const formatElementStringResult = (
  message: Gs1Message,
  options?: FormatElementStringOptions,
): Result.Result<string, BarcodeError> => {
  const validated = validateMessageElements(message);

  if (Result.isFailure(validated)) {
    return Result.fail(validated.failure);
  }

  const elements = validated.success;
  const separator = options?.separator ?? "\x1D";
  const parts: Array<string> = [];

  for (let index = 0; index < elements.length; index += 1) {
    const element = elements[index];

    if (element === undefined) {
      continue;
    }

    const definition = aiDefinitions.get(element.ai);

    parts.push(`${element.ai}${element.value}`);

    if (definition?.variable === true && index < elements.length - 1) {
      parts.push(separator);
    }
  }

  return Result.succeed(Arr.join(parts, ""));
};

const hexValue = (value: string): Option.Option<number> =>
  hexPattern.test(value) ? Option.some(Number.parseInt(value, 16)) : Option.none();

const decodePercent = (value: string): Option.Option<string> => {
  let decoded = "";
  let index = 0;

  while (index < value.length) {
    const char = Str.slice(value, index, index + 1);

    if (char !== "%") {
      decoded += char;
      index += 1;
      continue;
    }

    const high = hexValue(Str.slice(value, index + 1, index + 2));
    const low = hexValue(Str.slice(value, index + 2, index + 3));

    if (Option.isNone(high) || Option.isNone(low)) {
      return Option.none();
    }

    decoded += String.fromCharCode(high.value * 16 + low.value);
    index += 3;
  }

  return Option.some(decoded);
};

interface DigitalLinkParts {
  readonly path: string;
  readonly query: string;
}

const parseDigitalLinkUri = (uri: string): Result.Result<DigitalLinkParts, BarcodeError> => {
  if (uri.length === 0) {
    return Result.fail(invalidGs1("GS1 Digital Link URI is empty"));
  }

  const schemeIndex = Str.indexOf(uri, "://");

  if (Option.isNone(schemeIndex) || schemeIndex.value === 0) {
    return Result.fail(invalidGs1("GS1 Digital Link must be an absolute URI"));
  }

  const remainder = Str.slice(uri, schemeIndex.value + 3);

  if (Option.isSome(Str.indexOf(remainder, "#"))) {
    return Result.fail(invalidGs1("GS1 Digital Link must not contain a fragment"));
  }

  const queryIndex = Option.getOrElse(Str.indexOf(remainder, "?"), () => remainder.length);
  const beforeQuery = Str.slice(remainder, 0, queryIndex);
  const query = Str.slice(remainder, queryIndex + 1);
  const slashIndex = Option.getOrElse(Str.indexOf(beforeQuery, "/"), () => -1);

  if (slashIndex < 0) {
    return Result.fail(invalidGs1("GS1 Digital Link must include a path"));
  }

  const authority = Str.slice(beforeQuery, 0, slashIndex);

  if (authority.length === 0) {
    return Result.fail(invalidGs1("GS1 Digital Link authority is empty"));
  }

  return Result.succeed({ path: Str.slice(beforeQuery, slashIndex), query });
};

const findPrimarySegmentIndex = (segments: ReadonlyArray<string>): number => {
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] ?? "";

    if (isPrimaryAi(segment)) {
      return index;
    }
  }

  return -1;
};

const parseDigitalLinkPath = (
  segments: ReadonlyArray<string>,
  elements: Array<Gs1Element>,
): Option.Option<BarcodeError> => {
  const start = findPrimarySegmentIndex(segments);

  if (start < 0) {
    return Option.some(invalidGs1("GS1 Digital Link is missing a primary identification key"));
  }

  for (let cursor = start; cursor < segments.length; cursor += 2) {
    const ai = segments[cursor] ?? "";
    const encoded = segments[cursor + 1];

    if (encoded === undefined) {
      return Option.some(invalidGs1("GS1 Digital Link path is missing a value", ai));
    }

    const definition = aiDefinitions.get(ai);

    if (definition === undefined) {
      return Option.some(invalidGs1("unknown application identifier", ai));
    }

    const value = decodePercent(encoded);

    if (Option.isNone(value)) {
      return Option.some(invalidGs1("GS1 Digital Link contains invalid percent encoding", ai));
    }

    const built = buildElement(definition, value.value, elements);

    if (Result.isFailure(built)) {
      return Option.some(built.failure);
    }

    elements.push(built.success);
  }

  return Option.none();
};

const parseDigitalLinkQuery = (
  query: string,
  elements: Array<Gs1Element>,
): Option.Option<BarcodeError> => {
  if (query.length === 0) {
    return Option.none();
  }

  const params = Str.split(query, "&");

  for (const param of params) {
    if (param.length === 0) {
      continue;
    }

    const equalsIndexOption = Str.indexOf(param, "=");

    if (Option.isNone(equalsIndexOption)) {
      return Option.some(invalidGs1("GS1 Digital Link query parameter must be AI=value"));
    }

    const equalsIndex = equalsIndexOption.value;
    const ai = Str.slice(param, 0, equalsIndex);
    const definition = aiDefinitions.get(ai);

    if (definition === undefined) {
      return Option.some(invalidGs1("unknown application identifier", ai));
    }

    const value = decodePercent(Str.slice(param, equalsIndex + 1));

    if (Option.isNone(value)) {
      return Option.some(invalidGs1("GS1 Digital Link contains invalid percent encoding", ai));
    }

    const built = buildElement(definition, value.value, elements);

    if (Result.isFailure(built)) {
      return Option.some(built.failure);
    }

    elements.push(built.success);
  }

  return Option.none();
};

const parseDigitalLinkResult = (uri: string): Result.Result<Gs1Message, BarcodeError> => {
  const parts = parseDigitalLinkUri(uri);

  if (Result.isFailure(parts)) {
    return Result.fail(parts.failure);
  }

  const segments = Str.split(parts.success.path, "/");
  const elements: Array<Gs1Element> = [];
  const pathError = parseDigitalLinkPath(segments, elements);

  if (Option.isSome(pathError)) {
    return Result.fail(pathError.value);
  }

  const queryError = parseDigitalLinkQuery(parts.success.query, elements);

  if (Option.isSome(queryError)) {
    return Result.fail(queryError.value);
  }

  if (Arr.filter(elements, (element) => isPrimaryAi(element.ai)).length !== 1) {
    return Result.fail(
      invalidGs1("GS1 Digital Link requires exactly one primary identification key"),
    );
  }

  return Result.succeed(Gs1Message.make({ elements }));
};

const normalizeDigitalLinkBase = (baseUrl: string): Result.Result<string, BarcodeError> => {
  if (baseUrl.length === 0 || /[?#]/u.test(baseUrl)) {
    return Result.fail(
      invalidGs1("GS1 Digital Link base URL must not contain a query or fragment"),
    );
  }

  const base = Str.replace(baseUrl, /\/+$/u, "");

  if (base.length === 0) {
    return Result.fail(invalidGs1("GS1 Digital Link base URL is empty"));
  }

  return Result.succeed(base);
};

const buildDigitalLink = (
  base: string,
  elements: ReadonlyArray<Gs1Element>,
): Result.Result<string, BarcodeError> => {
  const primaries = Arr.filter(elements, (element) => isPrimaryAi(element.ai));

  if (primaries.length !== 1) {
    return Result.fail(
      invalidGs1("GS1 Digital Link requires exactly one primary identification key"),
    );
  }

  const primary = primaries[0];

  if (primary === undefined) {
    return Result.fail(
      invalidGs1("GS1 Digital Link requires exactly one primary identification key"),
    );
  }

  const pathParts: Array<string> = [`${base}/${primary.ai}/${encodeURIComponent(primary.value)}`];
  const queryParts: Array<string> = [];

  for (const element of elements) {
    if (element.ai === primary.ai) {
      continue;
    }

    if (element.ai === "10" || element.ai === "21") {
      pathParts.push(`${element.ai}/${encodeURIComponent(element.value)}`);
      continue;
    }

    queryParts.push(`${element.ai}=${encodeURIComponent(element.value)}`);
  }

  const query = queryParts.length > 0 ? `?${Arr.join(queryParts, "&")}` : "";

  return Result.succeed(`${Arr.join(pathParts, "/")}${query}`);
};

const formatDigitalLinkResult = (
  baseUrl: string,
  message: Gs1Message,
): Result.Result<string, BarcodeError> => {
  const validated = validateMessageElements(message);

  if (Result.isFailure(validated)) {
    return Result.fail(validated.failure);
  }

  const base = normalizeDigitalLinkBase(baseUrl);

  if (Result.isFailure(base)) {
    return Result.fail(base.failure);
  }

  return buildDigitalLink(base.success, validated.success);
};

export const parseElementString = (raw: string): Effect.Effect<Gs1Message, BarcodeError> =>
  Effect.fromResult(parseElementStringResult(raw));

export const parseHri = (hri: string): Effect.Effect<Gs1Message, BarcodeError> =>
  Effect.fromResult(parseHriResult(hri));

export const formatElementString = (
  message: Gs1Message,
  options?: FormatElementStringOptions,
): Effect.Effect<string, BarcodeError> =>
  Effect.fromResult(formatElementStringResult(message, options));

export const formatHri = (message: Gs1Message): string =>
  Arr.join(
    Arr.map(message.elements, (element) => `(${element.ai})${element.value}`),
    "",
  );

export const parseDigitalLink = (uri: string): Effect.Effect<Gs1Message, BarcodeError> =>
  Effect.fromResult(parseDigitalLinkResult(uri));

export const formatDigitalLink = (
  baseUrl: string,
  message: Gs1Message,
): Effect.Effect<string, BarcodeError> =>
  Effect.fromResult(formatDigitalLinkResult(baseUrl, message));

export const encodeCode128 = (message: Gs1Message): Effect.Effect<BitRun, BarcodeError> =>
  Effect.gen(function* () {
    const elementString = yield* formatElementString(message, { separator: "\u00CF" });

    return yield* Code128.encode(elementString, { ean128: true });
  });
