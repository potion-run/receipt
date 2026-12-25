import * as Arr from "effect/Array";
import * as Equal from "effect/Equal";
import * as Hash from "effect/Hash";
import { NodeInspectSymbol, type Inspectable } from "effect/Inspectable";
import * as Pipeable from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

export type BarcodeSymbology =
  | "code128"
  | "code128a"
  | "code128b"
  | "code128c"
  | "ean13"
  | "ean8"
  | "upca"
  | "upce"
  | "code39"
  | "itf14";

export const BarcodeSymbologySchema = Schema.Literals([
  "code128",
  "code128a",
  "code128b",
  "code128c",
  "ean13",
  "ean8",
  "upca",
  "upce",
  "code39",
  "itf14",
]);

export class BitRun extends Schema.Class<BitRun, { readonly brand: unique symbol }>("BitRun")({
  symbology: BarcodeSymbologySchema,
  bits: Schema.String,
  text: Schema.String,
  guardIndices: Schema.Array(Schema.Finite).pipe(Schema.optionalKey),
}) {}

export type QrErrorCorrection = "L" | "M" | "Q" | "H";

export const QrErrorCorrectionSchema = Schema.Literals(["L", "M", "Q", "H"]);

export interface QrMatrixData {
  readonly version: number;
  readonly size: number;
  readonly errorCorrection: QrErrorCorrection;
  readonly mask: number;
  readonly modules: ReadonlyArray<boolean>;
}

const QrMatrixTypeId = "~recipt/barcode/QrMatrix";

export interface QrMatrix extends Equal.Equal, Pipeable.Pipeable, Inspectable {
  readonly [QrMatrixTypeId]: typeof QrMatrixTypeId;
  readonly version: number;
  readonly size: number;
  readonly errorCorrection: QrErrorCorrection;
  readonly mask: number;
  readonly modules: ReadonlyArray<boolean>;
}

export const isQrMatrix = (value: unknown): value is QrMatrix =>
  Predicate.hasProperty(value, QrMatrixTypeId);

const hasQrMatrixProperties = (value: Equal.Equal): value is QrMatrix =>
  Predicate.hasProperty(value, QrMatrixTypeId) &&
  Predicate.hasProperty(value, "version") &&
  Predicate.hasProperty(value, "size") &&
  Predicate.hasProperty(value, "errorCorrection") &&
  Predicate.hasProperty(value, "mask") &&
  Predicate.hasProperty(value, "modules");

const inspectMatrix = (matrix: QrMatrix) => ({
  _id: "recipt/barcode/QrMatrix",
  version: matrix.version,
  size: matrix.size,
  errorCorrection: matrix.errorCorrection,
  mask: matrix.mask,
});

export const QrMatrix = (data: QrMatrixData): QrMatrix => {
  const self: QrMatrix = {
    [QrMatrixTypeId]: QrMatrixTypeId,
    ...data,
    [Equal.symbol](that: Equal.Equal): boolean {
      return (
        hasQrMatrixProperties(that) &&
        self.version === that.version &&
        self.size === that.size &&
        self.errorCorrection === that.errorCorrection &&
        self.mask === that.mask &&
        self.modules.length === that.modules.length &&
        Arr.every(self.modules, (module, index) => module === that.modules[index])
      );
    },
    [Hash.symbol](): number {
      return Hash.combine(
        Hash.combine(
          Hash.combine(Hash.number(self.version), Hash.number(self.size)),
          Hash.hash(self.errorCorrection),
        ),
        Hash.combine(
          Hash.number(self.mask),
          Hash.string(
            Arr.join(
              Arr.map(self.modules, (module) => (module ? "1" : "0")),
              "",
            ),
          ),
        ),
      );
    },
    toString(): string {
      return `QrMatrix(${self.version}, ${self.size}, ${self.errorCorrection}, ${self.mask})`;
    },
    toJSON() {
      return inspectMatrix(self);
    },
    [NodeInspectSymbol]() {
      return inspectMatrix(self);
    },
    pipe() {
      return Pipeable.pipeArguments(this, arguments);
    },
  };

  return self;
};

export const getModule = (matrix: QrMatrix, x: number, y: number): boolean => {
  if (x < 0 || y < 0 || x >= matrix.size || y >= matrix.size) {
    return false;
  }

  return matrix.modules[y * matrix.size + x] ?? false;
};
