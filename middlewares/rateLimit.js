const AppError = require("../utils/appError");

// A small limiter that keeps its counts in memory. That is enough for one
// server process; with several, use a shared store such as Redis. Many phones on
// one mobile network share an address, so a limit per address has to be loose.
// Pass keyOf to count something more precise, such as the account.
const rateLimit = ({ windowMs, max, keyOf = (req) => req.ip }) => {
  const hits = new Map();

  const cleanUp = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, windowMs);
  cleanUp.unref();

  return (req, res, next) => {
    const now = Date.now();
    const key = keyOf(req);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count <= max) return next();

    res.set("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
    return next(
      new AppError("Too many attempts. Please wait a while and try again.", 429)
    );
  };
};

module.exports = rateLimit;
