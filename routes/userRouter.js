const express = require("express");
const router = express.Router();
const authController = require("../controllers/authController");
// const fs = require('fs');
const userControllers = require("./../controllers/userControllers");
const uploads = require("../middlewares/uploads");
const rateLimit = require("../middlewares/rateLimit");
const { requireAdmin } = require("../middlewares/requireRole");
const { createUser, getAllUsers, getUser, updateUsers, deleteUsers } =
  userControllers;
const { signup, login } = authController;
// const app = express();


const fifteenMinutes = 15 * 60 * 1000;
const accountOf = (req) =>
  String(req.body.email || req.body.phoneNumber || req.body.identifier || "")
    .trim()
    .toLowerCase();
const limitAddress = rateLimit({ windowMs: fifteenMinutes, max: 200 });
const limitLogins = rateLimit({
  windowMs: fifteenMinutes,
  max: 10,
  keyOf: (req) => `${req.ip} ${accountOf(req)}`,
});
const limitMails = rateLimit({
  windowMs: fifteenMinutes,
  max: 3,
  keyOf: accountOf,
});

router.route("/login").post(limitAddress, limitLogins, login);
router.route("/logout").get(authController.logout); // Route to log out user
router.route("/forgotPassword").post(limitAddress, limitMails, authController.forgotPassword);
router.route("/resetPassword/:token").patch(limitAddress, authController.resetPassword);


// router.use(authController.protect); // Protect all routes after this middleware

router.route("/updatePassword").patch(authController.protect, authController.updatePassword);
router.route("/me").get(authController.protect, userControllers.getMe, userControllers.getUser); // Route to create a new user
router
  .route("/updateMe")
  .patch(authController.protect, uploads.single("photo"), userControllers.updateMe); // Route to update user profile
router.route("/deleteMe").delete(authController.protect, userControllers.deleteMe); // Route to delete user profile



// Restrict all routes after this middleware to admin users
// router.use(authController.restrictTo("super admin"));

router.route("/").get(authController.protect, requireAdmin, getAllUsers);
router.route("/signup").post(limitAddress, uploads.single("photo"), signup); 

router.get('/check-auth', authController.protect, (req, res) => {
  res.json({ status: 'ok', user: req.user });
});


// People reach their own account through /me, /updateMe and /deleteMe.
router
  .route("/:id")
  .all(authController.protect, requireAdmin)
  .get(getUser)
  .patch(updateUsers)
  .delete(deleteUsers);

module.exports = router;
