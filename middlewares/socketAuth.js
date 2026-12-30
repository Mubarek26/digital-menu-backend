const { userFromToken } = require("../controllers/authController");
const { ADMINS, STAFF, hasRole } = require("./requireRole");
const { canManageRestaurant } = require("../utils/orderAccess");

// Live order events hold names, phone numbers and addresses, so only staff may
// listen. The dashboard and the driver app have to send the login token first
// (io(url, { auth: { token } })), or the jwt cookie. Set
// SOCKET_AUTH_REQUIRED=true once they do. Until then everything works as before.
const isRequired = () => process.env.SOCKET_AUTH_REQUIRED === "true";

const jwtCookie = (header) =>
  /(?:^|;\s*)jwt=([^;]+)/.exec(header || "")?.[1];

const authenticateSocket = async (socket, next) => {
  const token =
    socket.handshake.auth?.token || jwtCookie(socket.handshake.headers.cookie);
  socket.data.user = await userFromToken(token);
  if (isRequired() && !hasRole(socket.data.user, STAFF)) {
    return next(new Error("Not authorized"));
  }
  return next();
};

const mayJoinAdmins = (socket) =>
  !isRequired() || hasRole(socket.data.user, ADMINS);

const mayJoinRestaurant = async (socket, restaurantId) =>
  !isRequired() || canManageRestaurant(socket.data.user, restaurantId);

const mayJoinUser = (socket, userId) =>
  !isRequired() || String(socket.data.user?._id) === String(userId);

module.exports = {
  authenticateSocket,
  mayJoinAdmins,
  mayJoinRestaurant,
  mayJoinUser,
};
