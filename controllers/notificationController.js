const PushSubscription = require("../models/PushSubscription");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const { getPublicKey, isConfigured } = require("../utils/pushService");

exports.getVapidPublicKey = catchAsync(async (req, res) => {
  res.status(200).json({
    status: "success",
    configured: isConfigured(),
    publicKey: getPublicKey(),
  });
});

exports.subscribe = catchAsync(async (req, res, next) => {
  const { endpoint, keys } = req.body || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return next(new AppError("Valid push subscription (endpoint and keys) is required", 400));
  }

  const saved = await PushSubscription.findOneAndUpdate(
    { endpoint: String(endpoint) },
    {
      $set: {
        userId: req.user._id,
        role: req.user.role,
        keys: {
          p256dh: String(keys.p256dh),
          auth: String(keys.auth),
        },
        userAgent: String(req.headers["user-agent"] || "").slice(0, 250),
      },
    },
    { upsert: true, new: true }
  );

  res.status(201).json({
    status: "success",
    data: { id: saved._id },
  });
});

exports.unsubscribe = catchAsync(async (req, res, next) => {
  const { endpoint } = req.body || {};
  if (!endpoint) {
    return next(new AppError("Subscription endpoint is required", 400));
  }

  await PushSubscription.deleteOne({
    endpoint: String(endpoint),
    userId: req.user._id,
  });

  res.status(200).json({
    status: "success",
    message: "Unsubscribed from push notifications",
  });
});
