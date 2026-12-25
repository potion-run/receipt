import * as Layer from "effect/Layer";
import * as CheckStore from "./CheckStore.ts";
import * as ReceiptStore from "./ReceiptStore.ts";

export const checkStoreLayer = CheckStore.CheckStore.layer;

export const receiptStoreLayer = ReceiptStore.ReceiptStore.layer;

export const layer = Layer.mergeAll(checkStoreLayer, receiptStoreLayer);
