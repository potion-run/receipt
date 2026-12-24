let phase: "Open" | "Split" | "PartialTender" | "Paid" | "Voided" | "PartialRefund" = "Open";

const total = 4;

let splitCount: 1 | 2 | 3 = 1;

let paid = 0;

let refunded = 0;

export const split = (ways: 2 | 3) => {
  if (phase !== "Open") {
    return;
  }

  splitCount = ways;
  phase = "Split";
};

export const tender = (amount: 1 | 2 | 3 | 4) => {
  if (phase !== "Split" && phase !== "PartialTender") {
    return;
  }

  if (paid + amount > total) {
    return;
  }

  paid += amount;

  if (paid === total) {
    phase = "Paid";
  } else {
    phase = "PartialTender";
  }
};

export const voidCheck = () => {
  if (phase !== "Open" && phase !== "Split") {
    return;
  }

  if (paid > 0 || refunded > 0) {
    return;
  }

  phase = "Voided";
};

export const refund = (amount: 1 | 2 | 3 | 4) => {
  if (phase !== "Paid" && phase !== "PartialRefund") {
    return;
  }

  if (refunded + amount > paid) {
    return;
  }

  refunded += amount;
  phase = "PartialRefund";
};

export const noOverRefund = () => refunded <= paid && refunded <= total;

export const paidSumEqualsCheckTotal = () => phase !== "Paid" || paid === total;

export const paidNeverExceedsTotal = () => paid >= 0 && paid <= total;

export const voidImpossibleAfterTender = () => phase !== "Voided" || (paid === 0 && refunded === 0);

export const splitCountIsValid = () => splitCount >= 1 && splitCount <= 3;

export const phaseBounds = () => phase !== "PartialTender" || (paid > 0 && paid < total);
