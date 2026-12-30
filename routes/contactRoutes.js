const express = require("express");
const router = express.Router();
const rateLimit = require("../middlewares/rateLimit");
const { sendContactEmail } = require("../controllers/contactController");

router.post("/", rateLimit({ windowMs: 15 * 60 * 1000, max: 5 }), sendContactEmail);

module.exports = router;
