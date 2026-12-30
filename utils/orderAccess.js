const Restaurant = require("../models/restaurants");
const { ADMINS, STAFF, hasRole } = require("../middlewares/requireRole");

// The restaurant that a member of staff is tied to, or null.
const restaurantIdOf = async (user) => {
  if (hasRole(user, ["owner"])) {
    const restaurant = await Restaurant.findOne({ ownerId: user._id })
      .sort({ createdAt: -1 })
      .select("_id")
      .lean();
    return restaurant ? restaurant._id : null;
  }
  return user?.restaurantId || null;
};

// Whether this user may work with the orders and dishes of a restaurant.
// Waiters and drivers are not tied to a restaurant in the database yet, so they
// may work with every order, as before. Customers may work with none.
const canManageRestaurant = async (user, restaurantId) => {
  if (hasRole(user, ADMINS)) return true;
  if (!hasRole(user, STAFF)) return false;
  const own = await restaurantIdOf(user);
  if (hasRole(user, ["owner"])) {
    return own !== null && String(own) === String(restaurantId);
  }
  return own === null || String(own) === String(restaurantId);
};

module.exports = { restaurantIdOf, canManageRestaurant };
