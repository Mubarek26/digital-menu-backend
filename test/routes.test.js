// Runs the real app over http, with the database replaced by a few records in
// memory. Run with: npm test
process.env.NODE_ENV = "production";
process.env.JWT_SECRET = "test-secret";
process.env.JWT_EXPIRES_IN = "1h";
process.env.JWT_COOKIE_EXPIRES_IN = "1";
process.env.RESEND_API_KEY = "re_test";

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const MenuItem = require("../models/MenuItem");
const Order = require("../models/Order");
const Restaurant = require("../models/restaurants");
const Setting = require("../models/Setting");
const User = require("../models/UserModel");

const id = () => new mongoose.Types.ObjectId();
const user = (role, phoneNumber) =>
  new User({ _id: id(), name: role, email: `${role}@x.io`, role, phoneNumber });

const people = {
  customer: user("user", 251911111111),
  owner: user("Owner", 251922222222),
  driver: user("Delivery", 251933333333),
  manager: user("Manager", 251944444444),
};
const at = (lng, lat) => ({
  address: { coordinates: { type: "Point", coordinates: [lng, lat] } },
});
const own = new Restaurant({ name: "Own", ownerId: people.owner._id, ...at(37.55, 6.03) });
const other = new Restaurant({ name: "Other", ...at(37.55, 6.03) });
const dish = new MenuItem({ name: "Tibs", description: "-", category: "-", price: 200, restaurantId: own._id });
const soldOut = new MenuItem({ name: "Kitfo", description: "-", category: "-", price: 200, restaurantId: own._id, isAvailable: false });
const order = new Order({ orderId: "ORD1", restaurantId: other._id, phoneNumber: "251955555555", totalPrice: 1, location: { type: "Point", coordinates: [0, 0] } });

// A stand-in for a mongoose query: it can be chained and awaited.
const query = (value) => {
  const result = {
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
    catch: (reject) => Promise.resolve(value).catch(reject),
  };
  for (const step of ["select", "sort", "limit", "skip", "populate", "lean"]) {
    result[step] = () => result;
  }
  return result;
};
const byId = (list) => (value) =>
  query(list.find((doc) => String(doc._id) === String(value)) || null);

let asked = [];
let created = [];
User.findById = byId(Object.values(people));
User.findOne = (filter) => (asked.push(filter), query(null));
User.create = async (doc) => (created.push(doc), new User(doc));
Restaurant.findById = byId([own, other]);
Restaurant.findOne = ({ ownerId }) =>
  query(String(ownerId) === String(people.owner._id) ? own : null);
MenuItem.find = ({ _id }) =>
  query([dish, soldOut].filter((item) => _id.$in.includes(String(item._id))));
MenuItem.findById = byId([dish]);
Setting.findOne = () =>
  query({ delivery_fee: 0, delivery_per_km_rate: 10, max_delivery_distance_km: 0, service_fee: 20 });
Order.findById = byId([order]);
Order.find = (filter) => (asked.push(filter), query([order]));
Order.create = async (doc) => (created.push(doc), new Order(doc));

const app = require("../app");
let server;
let base;

test.before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
test.after(() => server.close());
test.beforeEach(() => {
  asked = [];
  created = [];
});

const send = async (method, path, { as, body } = {}) => {
  const headers = { "Content-Type": "application/json" };
  if (as) {
    const token = jwt.sign({ id: people[as]._id }, process.env.JWT_SECRET);
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(base + path, {
    method,
    headers,
    body: body && JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (err) {
    // Some answers are plain text.
  }
  return { status: response.status, json };
};

const newUser = {
  name: "A",
  email: "a@x.io",
  phoneNumber: "+251966666666",
  password: "12345678",
  passwordConfirm: "12345678",
};

test("staff routes turn away visitors and customers", async () => {
  const someone = people.driver._id;
  const routes = [
    ["GET", "/users"],
    ["GET", `/users/${someone}`],
    ["PATCH", `/users/${someone}`],
    ["DELETE", `/users/${someone}`],
    ["PATCH", "/settings"],
    ["POST", "/settings"],
    ["POST", "/categories"],
    ["PATCH", `/categories/${someone}`],
    ["DELETE", `/categories/${someone}`],
    ["POST", "/restaurants"],
    ["PUT", `/restaurants/${own._id}`],
    ["GET", "/order"],
    ["GET", `/order?restaurantId=${own._id}`],
    ["PATCH", `/order/update/${order._id}`],
    ["PATCH", `/order/confirmOrder/${order._id}`],
    ["GET", "/order/analytics/total-orders/all"],
    ["GET", "/order/analytics/total-revenue/all"],
    ["GET", "/order/analytics/top-selling-items"],
    ["GET", "/order/analytics/active-customers"],
    ["GET", "/analytics/owner-restaurant"],
    ["GET", "/delivery/report"],
  ];
  for (const [method, path] of routes) {
    const body = method === "GET" ? undefined : { status: "completed" };
    const visitor = await send(method, path, { body });
    assert.equal(visitor.status, 401, `visitor ${method} ${path}`);
    const customer = await send(method, path, { as: "customer", body });
    assert.equal(customer.status, 403, `customer ${method} ${path}`);
  }
});

test("only an administrator can hand out a role", async () => {
  const staff = { ...newUser, role: "superadmin" };
  assert.equal((await send("POST", "/users/signup", { body: staff })).status, 403);
  assert.equal(
    (await send("POST", "/users/signup", { as: "customer", body: staff })).status,
    403
  );
  assert.equal(
    (await send("POST", "/users/signup", { as: "manager", body: staff })).status,
    403
  );
  assert.equal(created.length, 0);

  assert.equal((await send("POST", "/users/signup", { body: newUser })).status, 200);
  assert.equal(created[0].role, "user");
  assert.equal(created[0].phoneNumber, "251966666666");

  const waiter = { ...newUser, role: "Waiter" };
  assert.equal(
    (await send("POST", "/users/signup", { as: "manager", body: waiter })).status,
    200
  );
  assert.equal(created[1].role, "Waiter");
});

test("an owner reaches only the own restaurant", async () => {
  const change = { as: "owner", body: { status: "completed" } };
  assert.equal((await send("PATCH", `/order/update/${order._id}`, change)).status, 403);
  assert.equal(
    (await send("GET", `/order?restaurantId=${other._id}`, { as: "owner" })).status,
    403
  );
});

test("customers only see orders of their own number", async () => {
  const body = { phoneNumber: { $ne: null } };
  const answer = await send("POST", "/order/recent-orders", { as: "customer", body });
  assert.equal(answer.status, 200);
  assert.deepEqual(asked.at(-1), {
    phoneNumber: { $in: ["251911111111", "+251911111111"] },
  });
});

test("the server decides what an order costs", async () => {
  const place = (extra) =>
    send("POST", "/order", {
      body: {
        orderType: "Delivery",
        phoneNumber: "251911111111",
        location: { lng: 37.6, lat: 6.03 },
        items: [{ _id: dish._id, quantity: 2 }],
        paymentStatus: "paid",
        totalPrice: 1,
        ...extra,
      },
    });

  assert.equal((await place({ deliveryFee: 0, serviceFee: 0 })).status, 201);
  const [cheat] = created;
  assert.equal(cheat.serviceFee, 20);
  assert.ok(cheat.deliveryFee > 50 && cheat.deliveryFee < 60);
  assert.equal(cheat.totalPrice, 400 + 20 + cheat.deliveryFee);
  assert.equal(cheat.paymentStatus, undefined);

  // A fee close to the real one is what the customer was shown, so it stays.
  await place({ deliveryFee: 55, serviceFee: 20 });
  assert.equal(created[1].deliveryFee, 55);

  assert.equal((await place({ restaurantId: other._id })).status, 400);
  assert.equal((await place({ items: [{ _id: soldOut._id, quantity: 1 }] })).status, 400);
  assert.equal((await place({ items: [{ _id: dish._id, quantity: 0.5 }] })).status, 400);
  assert.equal((await place({ items: { $ne: null } })).status, 400);
});

test("nobody can find out who has an account", async () => {
  const login = await send("POST", "/users/login", {
    body: { email: "nobody@x.io", password: "12345678" },
  });
  assert.equal(login.status, 401);
  assert.equal(login.json.message, "Incorrect credentials");

  const reset = await send("POST", "/users/forgotPassword", {
    body: { email: { $ne: null } },
  });
  assert.equal(reset.status, 200);
  assert.equal(typeof asked.at(-1).email, "string");
});

test("login attempts run out for one account, not for the next", async () => {
  const attempt = (email) =>
    send("POST", "/users/login", { body: { email, password: "wrong" } });
  for (let i = 0; i < 10; i++) {
    assert.equal((await attempt("one@x.io")).status, 401);
  }
  assert.equal((await attempt("one@x.io")).status, 429);
  assert.equal((await attempt("two@x.io")).status, 401);
});

test("bad tokens and bad input get an answer", async () => {
  const response = await fetch(`${base}/users/me`, {
    headers: { Authorization: "Bearer nonsense" },
  });
  assert.equal(response.status, 401);

  const broken = await fetch(`${base}/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{",
  });
  assert.equal(broken.status, 400);
});
