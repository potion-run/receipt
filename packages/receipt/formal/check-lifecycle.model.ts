let phase: "Open" | "Split" | "PartialTender" | "Paid" | "Voided" | "PartialRefund" = "Open";

const total = 4;

const initialGiftCardBalance = 4;

let splitCount: 1 | 2 | 3 = 1;

let paid = 0;

let refunded = 0;

let balanceDue = total;

let giftCardPaid = 0;

let cashPaid = 0;

let cardPaid = 0;

let giftCardRefunded = 0;

let cashRefunded = 0;

let cardRefunded = 0;

let giftCardBalance = initialGiftCardBalance;

export const split = (ways: 2 | 3) => {
  if (phase !== "Open") {
    return;
  }

  splitCount = ways;
  phase = "Split";
};

export const applyGiftCard = (amount: 1 | 2 | 3 | 4) => {
  if (phase !== "Split" && phase !== "PartialTender") {
    return;
  }

  if (paid + amount > total || amount > giftCardBalance) {
    return;
  }

  paid += amount;
  balanceDue -= amount;
  giftCardPaid += amount;
  giftCardBalance -= amount;

  if (paid === total) {
    phase = "Paid";
  } else {
    phase = "PartialTender";
  }
};

export const applyCashTender = (amount: 1 | 2 | 3 | 4) => {
  if (phase !== "Split" && phase !== "PartialTender") {
    return;
  }

  if (paid + amount > total) {
    return;
  }

  paid += amount;
  balanceDue -= amount;
  cashPaid += amount;

  if (paid === total) {
    phase = "Paid";
  } else {
    phase = "PartialTender";
  }
};

export const applyCardTender = (amount: 1 | 2 | 3 | 4) => {
  if (phase !== "Split" && phase !== "PartialTender") {
    return;
  }

  if (paid + amount > total) {
    return;
  }

  paid += amount;
  balanceDue -= amount;
  cardPaid += amount;

  if (paid === total) {
    phase = "Paid";
  } else {
    phase = "PartialTender";
  }
};

export const tender = (amount: 1 | 2 | 3 | 4) => {
  applyCardTender(amount);
};

export const voidCheck = () => {
  if (phase !== "Open" && phase !== "Split") {
    return;
  }

  if (
    paid > 0 ||
    refunded > 0 ||
    giftCardPaid > 0 ||
    cashPaid > 0 ||
    cardPaid > 0 ||
    giftCardRefunded > 0 ||
    cashRefunded > 0 ||
    cardRefunded > 0
  ) {
    return;
  }

  phase = "Voided";
};

export const refundToOriginalTender = (
  tender: "GiftCard" | "Cash" | "Card",
  amount: 1 | 2 | 3 | 4,
) => {
  if (phase !== "Paid" && phase !== "PartialRefund") {
    return;
  }

  if (refunded + amount > paid) {
    return;
  }

  if (tender === "GiftCard") {
    if (giftCardRefunded + amount > giftCardPaid) {
      return;
    }

    giftCardRefunded += amount;
    giftCardBalance += amount;
  } else if (tender === "Cash") {
    if (cashRefunded + amount > cashPaid) {
      return;
    }

    cashRefunded += amount;
  } else {
    if (cardRefunded + amount > cardPaid) {
      return;
    }

    cardRefunded += amount;
  }

  refunded += amount;
  phase = "PartialRefund";
};

export const refund = (amount: 1 | 2 | 3 | 4) => {
  refundToOriginalTender("Card", amount);
};

export const noOverRefund = () =>
  refunded <= paid &&
  refunded <= total &&
  giftCardRefunded <= giftCardPaid &&
  cashRefunded <= cashPaid &&
  cardRefunded <= cardPaid;

export const balanceConserved = () =>
  giftCardPaid + cashPaid + cardPaid === paid &&
  giftCardRefunded + cashRefunded + cardRefunded === refunded &&
  paid + balanceDue === total &&
  paid - refunded >= 0 &&
  giftCardBalance + giftCardPaid - giftCardRefunded === initialGiftCardBalance;

export const paidSumEqualsCheckTotal = () => phase !== "Paid" || paid === total;

export const paidNeverExceedsTotal = () => paid >= 0 && paid <= total;

export const voidImpossibleAfterTender = () =>
  phase !== "Voided" ||
  (paid === 0 &&
    refunded === 0 &&
    giftCardPaid === 0 &&
    cashPaid === 0 &&
    cardPaid === 0 &&
    giftCardRefunded === 0 &&
    cashRefunded === 0 &&
    cardRefunded === 0);

export const splitCountIsValid = () => splitCount >= 1 && splitCount <= 3;

export const phaseBounds = () =>
  phase !== "PartialTender" || (paid > 0 && paid < total && balanceDue > 0);
