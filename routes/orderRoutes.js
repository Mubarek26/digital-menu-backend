const express = require("express");
const router = express.Router();
const orderController = require("../controllers/orderController");
const authController = require("../controllers/authController");
const rateLimit = require("../middlewares/rateLimit");
const { requireManagement, requireStaff } = require("../middlewares/requireRole");
// Define routes for orders
router
  .route("/")
  .post(
    rateLimit({ windowMs: 60 * 1000, max: 60 }),
    orderController.createOrder
  ) // Create a new order
  .get(authController.protect, orderController.getAllOrders); // Get all orders
// get recent orders
router.route("/recent-orders").post(authController.protect, orderController.getRecentOrders); // Get recent orders for a restaurant

router.route("/confirmOrder/:orderId").patch(authController.protect, requireStaff, orderController.confirmOrder); // Restaurant confirms the order
router.route("/update/:id").patch(authController.protect, requireStaff, orderController.updateOrderStatus);
router.route("/:id/decline").post(authController.protect, requireStaff, orderController.declineAssignedOrder);
router.route("/getOrder/:id").get(authController.protect, orderController.getOrderById); // Get an order by ID

router
  .route("/analytics/total-revenue/:restaurantId")
  .get(authController.protect, requireManagement, orderController.getAllTotalRevenue); // Get total revenue from completed orders

router
  .route("/analytics/total-orders/:restaurantId")
  .get(authController.protect, requireManagement, orderController.getTotalOrders); // Get total revenue from completed orders

router
  .route("/analytics/top-selling-items")
  .get(authController.protect, requireManagement, orderController.getTopSellingItems); // Get top items sold
router
  .route("/analytics/active-customers")
  .get(authController.protect, requireManagement, orderController.activeCustomers); // Get top categories sold

router
  .route("/my-orders")
  .get(authController.protect, orderController.getMyOrders);

module.exports = router; // Export the router for use in app.js
