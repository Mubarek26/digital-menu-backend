// The apps show a fee before the order is placed, and the customer's position
// moves a little in between, so a small difference is normal.
const ALLOWED_SHARE = 0.9;

// Uses the fee that the customer was shown, unless it is lower than the real
// one by more than that. Without this, anyone could order with a fee of 0.
const checkFee = (shownFee, realFee) => {
  const real = Math.max(0, Number(realFee) || 0);
  if (shownFee === null || !Number.isFinite(shownFee)) return real;
  return shownFee >= real * ALLOWED_SHARE ? shownFee : real;
};

module.exports = checkFee;
