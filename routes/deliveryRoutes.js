const express = require("express");
const deliveryController = require("../controllers/deliveryController");
const authController = require("../controllers/authController");
const { requireStaff } = require("../middlewares/requireRole");

const router = express.Router();

router.route("/report").get(
    authController.protect,
    requireStaff,
	deliveryController.getDeliveryEarnings
);

module.exports = router;
