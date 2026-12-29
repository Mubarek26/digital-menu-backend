// utils/dispatcher.js
const cron = require("node-cron");
const User = require("../models/UserModel");
const Order = require("../models/Order");

const ROLE_MAP = {
  "Dine-In": "Waiter",
  Takeaway: "Waiter",
  Delivery: "Delivery",
};

const RESTAURANT_TIMEOUT_MS = 5 * 60 * 1000;
const ASSIGNMENT_TIMEOUT_MS = 60 * 1000;

// Module-scoped socket.io instance (set when dispatcher() starts)
let io = null;

// GLOBAL state shared across the entire backend
const orderTimers = new Map();
const orderTries = new Map();

// Build a non-PII summary for broadcast events (no phone, address, or GPS)
function buildPublicOrderSummary(order) {
  return {
    _id: order._id,
    orderId: order.orderId,
    orderType: order.orderType,
    restaurantId: order.restaurantId,
    status: order.status,
    deliveryFee: order.deliveryFee ?? 0,
    deliveryDistanceKm: order.deliveryDistanceKm ?? null,
    createdAt: order.createdAt,
  };
}

// ---------------------------------------------------------------------
// SAFE TIMER SET
// ---------------------------------------------------------------------
function setSafeTimeout(orderId, employeeId) {
  const key = String(orderId);
  if (orderTimers.has(key)) {
    clearTimeout(orderTimers.get(key));
  }

  const t = setTimeout(
    () => handleAssignmentTimeout(orderId, employeeId),
    ASSIGNMENT_TIMEOUT_MS
  );
  orderTimers.set(key, t);
}

// ---------------------------------------------------------------------
// ASSIGN EMPLOYEE TO ORDER
// ---------------------------------------------------------------------
async function assignEmployee(order, employee) {
  order.assignedEmployeeId = employee._id;
  order.status = "pending";
  await order.save();

  employee.last_assigned_at = new Date();
  await employee.save({ validateBeforeSave: false });

  const key = String(order._id);
  const tried = orderTries.get(key) || new Set();
  tried.add(String(employee._id));
  orderTries.set(key, tried);

  const fresh = await Order.findById(order._id).lean();

  if (io) {
    io.to(String(employee._id)).emit("order_assigned", { order: fresh });
  }

  setSafeTimeout(order._id, employee._id);
}

// ---------------------------------------------------------------------
// TIMEOUT HANDLER
// ---------------------------------------------------------------------
async function handleAssignmentTimeout(orderId, employeeId) {
  try {
    const order = await Order.findById(orderId);
    if (!order) return;

    if (
      order.status !== "pending" ||
      String(order.assignedEmployeeId) !== String(employeeId)
    ) {
      return;
    }

    order.assignedEmployeeId = null;
    await order.save();

    const key = String(order._id);
    orderTimers.delete(key);

    const tried = orderTries.get(key) || new Set();

    const nextEmployee = await User.findOne({
      role: ROLE_MAP[order.orderType],
      status: "available",
      active: true,
      _id: { $nin: [...tried] },
    }).sort({ last_assigned_at: 1 });

    if (!nextEmployee) {
      if (io) {
        const room = order.restaurantId
          ? `restaurant_${String(order.restaurantId)}`
          : null;
        if (room) {
          io.to(room).emit("order_available", { orderId, order });
        }
        io.to("admins").emit("order_available", { orderId, order });

        // Broadcast only a redacted summary so customer PII (phone, address,
        // coordinates) is never leaked to every connected socket.
        io.emit("order_available_global", {
          orderId,
          message: "An order is available for pickup",
          summary: buildPublicOrderSummary(order),
        });
      }

      orderTries.delete(key);
      return;
    }

    await assignEmployee(order, nextEmployee);
  } catch (err) {
    console.error("[dispatcher] Timeout handler error:", err.message);
  }
}

// ---------------------------------------------------------------------
// START DISPATCHER (REQUIRES IO)
// ---------------------------------------------------------------------
function dispatcher(ioInstance) {
  io = ioInstance;

  cron.schedule("*/30 * * * * *", async () => {
    try {
      const cutoff = new Date(Date.now() - RESTAURANT_TIMEOUT_MS);
      const staleOrders = await Order.find({
        status: "pending",
        restaurantConfirmed: false,
        createdAt: { $lte: cutoff },
      });

      for (const order of staleOrders) {
        order.status = "cancelled";
        await order.save({ validateBeforeSave: false });

        const key = String(order._id);
        orderTries.delete(key);

        if (orderTimers.has(key)) {
          clearTimeout(orderTimers.get(key));
          orderTimers.delete(key);
        }
      }

      const unassigned = await Order.find({
        status: "pending",
        assignedEmployeeId: null,
        restaurantConfirmed: true,
      });

      for (const order of unassigned) {
        const employee = await User.findOne({
          role: ROLE_MAP[order.orderType],
          status: "available",
          active: true,
        }).sort({ last_assigned_at: 1 });

        if (employee) {
          await assignEmployee(order, employee);
        }
      }
    } catch (err) {
      console.error("[dispatcher] Cron error:", err.message);
    }
  });
}

module.exports = {
  dispatcher,
  orderTimers,
  orderTries,
  buildPublicOrderSummary,
};
