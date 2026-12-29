const AppError = require("../utils/appError");

const normalize = (role) => String(role || "").trim().toLowerCase();

// Everyone who works for the platform or a restaurant. Customers sign up as
// "user" and never belong here.
const STAFF = ["superadmin", "admin", "manager", "owner", "waiter", "delivery"];
// Those who may see figures and customers.
const MANAGEMENT = ["superadmin", "admin", "manager", "owner"];
const ADMINS = ["superadmin", "admin", "manager"];

const hasRole = (user, roles) => roles.includes(normalize(user?.role));

// Use after authController.protect.
const requireRole = (roles) => (req, res, next) =>
  hasRole(req.user, roles)
    ? next()
    : next(new AppError("You do not have permission to do this.", 403));

module.exports = {
  STAFF,
  ADMINS,
  hasRole,
  requireStaff: requireRole(STAFF),
  requireManagement: requireRole(MANAGEMENT),
  requireAdmin: requireRole(ADMINS),
};
