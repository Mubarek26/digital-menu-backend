const express = require("express");
const authController = require("../controllers/authController");
const notificationController = require("../controllers/notificationController");

const router = express.Router();

router.get("/vapid-public-key", authController.protect, notificationController.getVapidPublicKey);
router.post("/subscribe", authController.protect, notificationController.subscribe);
router.delete("/unsubscribe", authController.protect, notificationController.unsubscribe);

module.exports = router;
