// Run with: npm test
const test = require("node:test");
const assert = require("node:assert/strict");

const checkFee = require("../utils/checkFee");
const calculateDeliveryFee = require("../utils/calculateDeliveryFee");
const escapeHtml = require("../utils/escapeHtml");
const { adminTemplate } = require("../utils/emailTemplate");
const { imageFileName, isImage } = require("../utils/imageFile");
const rateLimit = require("../middlewares/rateLimit");
const { requireAdmin, requireStaff } = require("../middlewares/requireRole");
const errorHandler = require("../controllers/globalErrorHandler");

const run = (middleware, req) => {
  let result = "not called";
  middleware(req, { set() {} }, (err) => (result = err ? err.statusCode : "ok"));
  return result;
};

const answerFor = (err, env) => {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  const answer = {};
  const res = {
    headersSent: false,
    status(code) {
      answer.code = code;
      return this;
    },
    json(body) {
      answer.body = body;
    },
  };
  const original = console.error;
  console.error = () => {};
  errorHandler(err, {}, res, () => {});
  console.error = original;
  process.env.NODE_ENV = before;
  return answer;
};

test("customers get past neither the staff nor the admin check", () => {
  for (const user of [undefined, {}, { role: "user" }, { role: "nobody" }]) {
    assert.equal(run(requireStaff, { user }), 403);
    assert.equal(run(requireAdmin, { user }), 403);
  }
  assert.equal(run(requireStaff, { user: { role: "Delivery" } }), "ok");
  assert.equal(run(requireAdmin, { user: { role: "Delivery" } }), 403);
  assert.equal(run(requireAdmin, { user: { role: "Manager" } }), "ok");
});

test("a fee can not be lowered by the sender", () => {
  assert.equal(checkFee(0, 50), 50);
  assert.equal(checkFee(-10, 50), 50);
  assert.equal(checkFee(null, 50), 50);
  assert.equal(checkFee(49.5, 50), 49.5);
});

test("distance limit, with 0 as no limit", () => {
  const at = (maxDistanceKm) =>
    calculateDeliveryFee({
      restaurantCoords: [37.55, 6.03],
      customerCoords: [37.65, 6.03],
      perKmRate: 10,
      maxDistanceKm,
    });
  assert.equal(at(5).exceededDistance, true);
  assert.equal(at(20).exceededDistance, false);
  assert.equal(at(0).exceededDistance, false);
});

test("an upload is never saved under the sender's file name", () => {
  const file = { mimetype: "image/png", originalname: "evil.html" };
  assert.match(imageFileName(file), /^\d+-[0-9a-f]{16}\.png$/);
  assert.equal(isImage({ mimetype: "text/html" }), false);
  assert.equal(isImage({ mimetype: "constructor" }), false);
});

test("contact messages can not add markup to the mail", () => {
  assert.equal(escapeHtml("<a href='x'>&"), "&lt;a href=&#39;x&#39;&gt;&amp;");
  assert.ok(!adminTemplate("<script>", "a@b.c", "<img>").includes("<script>"));
});

test("the limiter counts per key and says when to come back", () => {
  const limit = rateLimit({
    windowMs: 60000,
    max: 2,
    keyOf: (req) => req.body.email,
  });
  const from = (email) => run(limit, { body: { email } });
  assert.deepEqual([from("a"), from("a"), from("a")], ["ok", "ok", 429]);
  assert.equal(from("b"), "ok");
});

test("every environment answers, and only development shows details", () => {
  for (const env of ["production", "development_render", undefined]) {
    const { code, body } = answerFor(new Error("secret detail"), String(env));
    assert.equal(code, 500);
    assert.ok(!JSON.stringify(body).includes("secret detail"));
  }
  assert.equal(
    answerFor(new Error("detail"), "development").body.message,
    "detail"
  );
  const expired = Object.assign(new Error("jwt expired"), {
    name: "TokenExpiredError",
  });
  assert.equal(answerFor(expired, "production").code, 401);
});
