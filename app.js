const express = require("express");
const mongoose = require("mongoose");
const AppError = require("./utils/appError");
const globalErrorHandler = require("./controllers/globalErrorHandler");
const dotenv = require("dotenv");
const path = require("path");
const menuRoutes = require("./routes/menuRoutes"); // Import menu routes
const orderRoutes = require("./routes/orderRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
// const cors = require('cors');
const cookieParser = require("cookie-parser");
const userRouter = require("./routes/userRouter"); // Import user routes
const paymentRoutes = require("./routes/paymentRoutes");
const restaurantRoues = require("./routes/restaurantRoutes");
const setupSwagger = require("./swagger/swagger");
const settingsRoutes = require("./routes/settingsRoutes");
const analyticsRoutes = require("./routes/analyticsRoute");
const contactRoutes = require("./routes/contactRoutes");
const deliveryRoutes = require("./routes/deliveryRoutes");
const notificationRoutes = require("./routes/notificationRoutes");

dotenv.config(); // Load environment variables
const app = express();
setupSwagger(app);
// app.use(cors())
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
const cors = require("cors");

// Trust proxy so secure cookies work when the app is behind Render or another
// proxy/load-balancer. This lets Express know the connection is secure.
app.set("trust proxy", 1);

// Allowlist origins for CORS. Read deployed frontend origin(s) from
// environment variables FRONTEND_URL (single) or FRONTEND_URLS
// (comma-separated). Local dev origins are appended automatically.
const frontendOrigins = (
  process.env.FRONTEND_URLS ||
  process.env.FRONTEND_URL ||
  ""
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const allowedOrigins = [
  ...frontendOrigins,
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "https://digital-menu-backend-73fs.onrender.com/api/v1",
  "https://digital-menu-backend-73fs.onrender.com",
  "https://digital-menu-tau-five.vercel.app",
  "http://localhost:8080",
  "https://saro-delivery-backend-3003fd28f5b8.herokuapp.com",
  "https://saro-delivery-backend-3003fd28f5b8.herokuapp.com/api/v1",
  "https://saro-dev.vercel.app",
  "https://saro-prod.vercel.app",
  "https://saro-landing-dev.vercel.app",
  "http://localhost:3000",
];

app.use(
  cors({
    origin: (origin, callback) => {
      // allow requests with no origin (like mobile apps or curl)
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error("CORS origin not allowed"), false);
    },
    credentials: true,
  })
);

// Serve uploaded files (menu images, restaurant images, etc.) from the uploads folder
// as pictures only, never as pages or scripts.
const servePictures = express.static(path.join(__dirname, "uploads"), {
  setHeaders: (res) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Content-Security-Policy", "default-src 'none'; sandbox");
  },
});
app.use("/images", servePictures);
app.use("/uploads", servePictures);
//routes to handle menu items

app.use("/api/v1/menu", menuRoutes); // Import and use menu routes
// Mount restaurant routes before the menu alias so specific restaurant paths
// (e.g. /api/v1/restaurants/my) are handled by restaurantRoues instead of
// being captured by menuRoutes' dynamic '/:id' route.
app.use("/api/v1/restaurants", restaurantRoues);
// Alias: also mount menu routes under /api/v1/restaurants (kept after the
// restaurant routes to avoid route collisions with explicit restaurant paths)
app.use("/api/v1/restaurants", menuRoutes);
app.use("/api/v1/order", orderRoutes); // Import and use menu routes
app.use("/api/v1/users", userRouter);
app.use("/api/v1/categories", categoryRoutes);
app.use("/api/v1/payment", paymentRoutes);
app.use("/api/v1/settings", settingsRoutes);
app.use("/api/v1/analytics", analyticsRoutes);
app.use("/api/v1/contact", contactRoutes);
app.use("/api/v1/delivery", deliveryRoutes);
app.use("/api/v1/notifications", notificationRoutes);
// (restaurant routes already mounted above)
// console.log('app: mounted /api/v1/settings');
app.get("/favicon.ico", (req, res) => {
  res.status(204).end();
});
app.all("*", (req, res, next) => {
  const error = new AppError(
    `Can't find ${req.originalUrl} on this server!`,
    404
  );
  next(error); // Pass the error to the next middleware
});

// Global error handling middleware
app.use(globalErrorHandler);

module.exports = app;
