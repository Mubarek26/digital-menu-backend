// utils/pushService.js
// Sends Web Push notifications (VAPID) to subscribed browsers/PWAs.
// Gracefully degrades when `web-push` is not installed or VAPID env vars are missing.
const PushSubscription = require("../models/PushSubscription");

let webpush = null;
try {
  // eslint-disable-next-line global-require
  webpush = require("web-push");
} catch {
  webpush = null;
}

let vapidConfigured = false;

function ensureVapidConfigured() {
  if (vapidConfigured) return true;
  if (!webpush) return false;

  const publicKey = (process.env.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || "").trim();
  const subject = (process.env.VAPID_SUBJECT || "mailto:admin@sarodelivery.com").trim();

  if (!publicKey || !privateKey) return false;

  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

function isConfigured() {
  return ensureVapidConfigured();
}

function getPublicKey() {
  return (process.env.VAPID_PUBLIC_KEY || "").trim() || null;
}

async function sendToSubscriptions(subscriptions, payload) {
  if (!ensureVapidConfigured() || !Array.isArray(subscriptions) || subscriptions.length === 0) {
    return { sent: 0, failed: 0, skipped: true };
  }

  const body = JSON.stringify({
    title: payload.title || "Saro Delivery",
    body: payload.body || "",
    url: payload.url || "/my-orders",
    tag: payload.tag || "saro-order-alert",
    requireInteraction: payload.requireInteraction !== false,
    urgent: Boolean(payload.urgent),
    data: payload.data || {},
  });

  let sent = 0;
  let failed = 0;
  const staleIds = [];

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
          },
          body,
          {
            TTL: 60,
            urgency: payload.urgent ? "high" : "normal",
          }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const code = err?.statusCode;
        if (code === 404 || code === 410) {
          staleIds.push(sub._id);
        }
      }
    })
  );

  if (staleIds.length > 0) {
    await PushSubscription.deleteMany({ _id: { $in: staleIds } }).catch(() => {});
  }

  return { sent, failed, skipped: false };
}

async function sendPushToUser(userId, payload) {
  if (!userId || !ensureVapidConfigured()) {
    return { sent: 0, failed: 0, skipped: true };
  }
  const subscriptions = await PushSubscription.find({ userId }).lean();
  return sendToSubscriptions(subscriptions, payload);
}

async function sendPushToUsers(userIds, payload) {
  if (!Array.isArray(userIds) || userIds.length === 0 || !ensureVapidConfigured()) {
    return { sent: 0, failed: 0, skipped: true };
  }
  const subscriptions = await PushSubscription.find({
    userId: { $in: userIds },
  }).lean();
  return sendToSubscriptions(subscriptions, payload);
}

module.exports = {
  isConfigured,
  getPublicKey,
  sendPushToUser,
  sendPushToUsers,
};
