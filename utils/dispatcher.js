// utils/dispatcher.js
const cron = require("node-cron");
const User = require("../models/UserModel");
const Order = require("../models/Order");
const { sendPushToUser } = require("./pushService");

const ROLE_MAP = {
  "Dine-In": "Waiter",
  Takeaway: "Waiter",
  Delivery: "Delivery",
};

const RESTAURANT_TIMEOUT_MS = 5 * 60 * 1000;
const ASSIGNMENT_TIMEOUT_MS = 60 * 1000;
const MAX_ACTIVE_ORDERS_PER_DRIVER = Math.max(
  1,
  Number(process.env.MAX_ACTIVE_ORDERS_PER_DRIVER) || 1
);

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

function clearOrderDispatch(orderId) {
  const key = String(orderId);
  orderTries.delete(key);
  if (orderTimers.has(key)) {
    clearTimeout(orderTimers.get(key));
    orderTimers.delete(key);
  }
}

async function countActiveOrders(driverId) {
  return Order.countDocuments({
    assignedEmployeeId: driverId,
    status: { $in: ["accepted", "in transit"] },
  });
}

// Keep a driver's status synced with active order count (available <-> busy).
// Never overrides "offline" or "suspended".
async function syncDriverAvailability(driverId, ioInstance) {
  if (!driverId) return null;
  const socketIo = ioInstance || io;
  const driver = await User.findById(driverId).select("status role active");
  if (!driver || driver.active === false) return null;
  if (driver.status === "offline" || driver.status === "suspended") {
    return driver.status;
  }

  const activeCount = await countActiveOrders(driverId);
  let nextStatus = driver.status;
  if (activeCount >= MAX_ACTIVE_ORDERS_PER_DRIVER) {
    nextStatus = "busy";
  } else if (driver.status === "busy") {
    nextStatus = "available";
  }

  if (nextStatus !== driver.status) {
    driver.status = nextStatus;
    await driver.save({ validateBeforeSave: false });
    if (socketIo) {
      const payload = {
        driverId: String(driver._id),
        status: nextStatus,
        activeOrders: activeCount,
        maxActiveOrders: MAX_ACTIVE_ORDERS_PER_DRIVER,
      };
      socketIo.to(String(driver._id)).emit("driver:status_changed", payload);
      socketIo.to("admins").emit("driver:status_changed", payload);
    }
  }
  return nextStatus;
}

async function findNextEligibleEmployee(role, excludeIds = []) {
  const candidates = await User.find({
    role,
    status: "available",
    active: true,
    _id: { $nin: excludeIds },
  })
    .sort({ last_assigned_at: 1 })
    .limit(20)
    .select("_id status role active last_assigned_at");

  for (const candidate of candidates) {
    const activeCount = await countActiveOrders(candidate._id);
    if (activeCount < MAX_ACTIVE_ORDERS_PER_DRIVER) {
      return candidate;
    }
  }
  return null;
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
  const expiresAt = new Date(Date.now() + ASSIGNMENT_TIMEOUT_MS);

  order.assignedEmployeeId = employee._id;
  order.status = "pending";
  order.assignmentExpiresAt = expiresAt;
  await order.save();

  employee.last_assigned_at = new Date();
  await employee.save({ validateBeforeSave: false });

  const key = String(order._id);
  const tried = orderTries.get(key) || new Set();
  tried.add(String(employee._id));
  orderTries.set(key, tried);

  const fresh = await Order.findById(order._id).lean();

  if (io) {
    io.to(String(employee._id)).emit("order_assigned", {
      order: fresh,
      expiresAt: expiresAt.toISOString(),
    });
  }

  // Send high-priority Web Push so locked/backgrounded devices still alert
  sendPushToUser(employee._id, {
    title: "New Delivery Assignment!",
    body: `Order #${order.orderId} — ETB ${Number(order.totalPrice || 0).toFixed(0)}. Tap to accept within 60s.`,
    url: "/my-orders",
    tag: `order-${order._id}`,
    requireInteraction: true,
    urgent: true,
    data: {
      orderId: String(order._id),
      displayOrderId: order.orderId,
      expiresAt: expiresAt.toISOString(),
    },
  }).catch(() => {});

  setSafeTimeout(order._id, employee._id);
}

async function broadcastAvailableOrder(order) {
  const orderId = order._id;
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
}

async function reassignOrder(order, excludeId) {
  const key = String(order._id);
  const tried = orderTries.get(key) || new Set();
  if (excludeId) tried.add(String(excludeId));
  orderTries.set(key, tried);

  const nextEmployee = await findNextEligibleEmployee(
    ROLE_MAP[order.orderType],
    [...tried]
  );

  if (!nextEmployee) {
    await broadcastAvailableOrder(order);
    orderTries.delete(key);
    return null;
  }

  await assignEmployee(order, nextEmployee);
  return nextEmployee;
}

// ---------------------------------------------------------------------
// DECLINE ORDER (IMMEDIATE RE-ASSIGNMENT)
// ---------------------------------------------------------------------
async function declineOrder(orderId, employeeId, reason = "", ioInstance) {
  const socketIo = ioInstance || io;
  const order = await Order.findById(orderId);
  if (!order) {
    const err = new Error("Order not found");
    err.statusCode = 404;
    throw err;
  }

  if (
    order.status !== "pending" ||
    String(order.assignedEmployeeId) !== String(employeeId)
  ) {
    const err = new Error("You can only decline a pending order assigned to you");
    err.statusCode = 400;
    throw err;
  }

  const key = String(order._id);
  if (orderTimers.has(key)) {
    clearTimeout(orderTimers.get(key));
    orderTimers.delete(key);
  }

  order.assignedEmployeeId = null;
  order.assignmentExpiresAt = null;
  order.declinedBy = order.declinedBy || [];
  order.declinedBy.push({
    driverId: employeeId,
    reason: String(reason || "").trim().slice(0, 200),
    declinedAt: new Date(),
  });
  await order.save();

  if (socketIo) {
    socketIo.to(String(employeeId)).emit("order_unassigned", {
      orderId: String(order._id),
      message: "Order declined and reassigned",
    });
  }

  await syncDriverAvailability(employeeId, socketIo);
  const nextEmployee = await reassignOrder(order, employeeId);

  return {
    order,
    reassigned: Boolean(nextEmployee),
    nextDriverId: nextEmployee ? String(nextEmployee._id) : null,
  };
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
    order.assignmentExpiresAt = null;
    await order.save();

    const key = String(order._id);
    orderTimers.delete(key);

    if (io) {
      io.to(String(employeeId)).emit("order_unassigned", {
        orderId: String(order._id),
        message: "Assignment expired (no response in 60s)",
      });
    }

    await reassignOrder(order, employeeId);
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
        order.assignmentExpiresAt = null;
        await order.save({ validateBeforeSave: false });
        clearOrderDispatch(order._id);
      }

      const unassigned = await Order.find({
        status: "pending",
        assignedEmployeeId: null,
        restaurantConfirmed: true,
      });

      for (const order of unassigned) {
        const employee = await findNextEligibleEmployee(
          ROLE_MAP[order.orderType],
          []
        );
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
  clearOrderDispatch,
  declineOrder,
  syncDriverAvailability,
  countActiveOrders,
  MAX_ACTIVE_ORDERS_PER_DRIVER,
  ASSIGNMENT_TIMEOUT_MS,
};
