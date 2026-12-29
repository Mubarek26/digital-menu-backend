const express = require("express");

const uploads = require("../middlewares/uploads");
const {
  createRestaurant,
  getAllRestaurants,
  getRestaurantById,
  assignOwner,
  updateRestaurant,
  deleteRestaurant,
  getMyRestaurants,
} = require("../controllers/restaurantController");

const authcontroller = require("../controllers/authController");
const { requireAdmin } = require("../middlewares/requireRole");

const router = express.Router();

// Create & list restaurants
router
  .route("/")
  // The token is in a header or cookie, so nothing is saved to disk before we
  // know who is asking.
  .post(authcontroller.protect, requireAdmin, uploads, createRestaurant)  // Admin only
  .get(authcontroller.protect, getAllRestaurants);              // Public or authenticated

// Get, update, delete specific restaurant
router.route("/my")
.get(authcontroller.protect,getMyRestaurants);
router
  .route("/:id")
  .get(authcontroller.protect, getRestaurantById)
  // Allow updating images via multipart/form-data as well
  .put(authcontroller.protect, requireAdmin, uploads, updateRestaurant)
  .delete(authcontroller.protect, deleteRestaurant);


// Get restaurants for authenticated owner

// Assign owner (admin only)
router.route("/:id/assignOwner").put(authcontroller.protect, assignOwner);

module.exports = router;
