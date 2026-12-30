
const connectDB = require('./config/db');
const http = require('http');
const Order = require('./models/Order');
const User = require('./models/UserModel');
const {
  authenticateSocket,
  mayJoinAdmins,
  mayJoinRestaurant,
  mayJoinUser,
} = require('./middlewares/socketAuth');
const { STAFF, hasRole } = require('./middlewares/requireRole');
const dotenv = require('dotenv');
dotenv.config();

const PORT = process.env.PORT || 5000;
const app = require('./app');

// Start server after DB connect so background jobs (dispatcher)
// can safely access DB and socket.io without circular requires.
(async () => {
  try {
    await connectDB();

    const server = http.createServer(app);

    // Setup socket.io
const allowedOrigins = [
  process.env.FRONTEND_URL,
  process.env.LOCALHOST_5173,
  process.env.LOCALHOST_5174,
  process.env.BACKEND_URL,
]
    const { Server } = require('socket.io');
    const io = new Server(server, {
      cors: {
        origin: allowedOrigins,
        methods: ['GET', 'POST'],
        credentials: true,
      },
      pingInterval: 25000,
      pingTimeout: 6000,
      allowEIO3: true,
    });

    io.use(authenticateSocket);

    // Attach io to express so controllers can use it
    app.set('io', io);


    // Export io and server for other modules that `require` this file
    module.exports = { io, server };

    // Load dispatcher AFTER io is available and DB is connected
    try {



     const { dispatcher } = require("./utils/dispatcher");
      dispatcher(io);
    } catch (err) {
      console.error('Failed to load dispatcher:', err);
    }

    // Handle socket connections
    io.on('connection', (socket) => {
      console.log('🟢 New client connected:', socket.id);

      // Allow superadmins/managers to subscribe to all order events
      socket.on('joinAdmin', () => {
        try {
          if (!mayJoinAdmins(socket)) return;
          socket.join('admins');
          console.log(`🔔 Socket ${socket.id} joined admins room`);
        } catch (err) {
          console.error('[server] Error joining admins room:', err);
        }
      });

      socket.on('joinRestaurant', async (restaurantId) => {

        try {
          if (!restaurantId) return;
          if (!(await mayJoinRestaurant(socket, restaurantId))) return;
          const room = `restaurant_${String(restaurantId)}`;
          socket.join(room);
          console.log(`🔔 Socket ${socket.id} joined room: ${room}`);
        } catch (err) {

          console.error('[server] Error joining restaurant room:', err);
        }
      });

      socket.on('leaveRestaurant', (restaurantId) => {

        try {
          if (!restaurantId) return;
          const room = `restaurant_${String(restaurantId)}`;
          socket.leave(room);
          console.log(`🔕 Socket ${socket.id} left room: ${room}`);
        } catch (err) {

          console.error('[server] Error leaving restaurant room:', err);
        }
      });

      socket.on('join_room', (userId) => {
        if (!mayJoinUser(socket, userId)) return;
        socket.join(String(userId));
        console.log(`🔔 Socket ${socket.id} joined room: ${userId}`);
      });

      socket.on('joinOrder', (orderId) => {
        if (!orderId) return;
        socket.join(`order_${String(orderId)}`);
      });

      socket.on('leaveOrder', (orderId) => {
        if (!orderId) return;
        socket.leave(`order_${String(orderId)}`);
      });

      // Live driver GPS updates relayed to order tracking, restaurant, and admin rooms
      socket.on('driver:location', async (payload) => {
        try {
          const { orderId, lat, lng, heading, speed } = payload || {};
          const latNum = Number(lat);
          const lngNum = Number(lng);
          if (
            !orderId ||
            !Number.isFinite(latNum) ||
            !Number.isFinite(lngNum) ||
            latNum < -90 ||
            latNum > 90 ||
            lngNum < -180 ||
            lngNum > 180
          ) {
            return;
          }

          const authRequired = process.env.SOCKET_AUTH_REQUIRED === 'true';
          if (authRequired && !hasRole(socket.data.user, STAFF)) {
            return;
          }

          const order = await Order.findById(orderId).select(
            'orderId restaurantId assignedEmployeeId status'
          );
          if (!order || order.status !== 'in transit') return;

          if (
            authRequired &&
            String(order.assignedEmployeeId) !== String(socket.data.user?._id)
          ) {
            return;
          }

          const updatedAt = new Date();
          const locationUpdate = {
            lat: latNum,
            lng: lngNum,
            heading: Number.isFinite(Number(heading)) ? Number(heading) : null,
            speed: Number.isFinite(Number(speed)) ? Number(speed) : null,
            updatedAt,
          };

          await Order.findByIdAndUpdate(order._id, {
            $set: { driverLocation: locationUpdate },
          });

          if (order.assignedEmployeeId) {
            await User.findByIdAndUpdate(order.assignedEmployeeId, {
              $set: {
                currentLocation: {
                  type: 'Point',
                  coordinates: [lngNum, latNum],
                  updatedAt,
                },
              },
            });
          }

          const eventPayload = {
            orderId: order.orderId,
            orderMongoId: String(order._id),
            driverId: order.assignedEmployeeId
              ? String(order.assignedEmployeeId)
              : null,
            ...locationUpdate,
            updatedAt: updatedAt.toISOString(),
          };

          io.to(`order_${String(order.orderId)}`).emit('driver:location', eventPayload);
          if (order.restaurantId) {
            io.to(`restaurant_${String(order.restaurantId)}`).emit(
              'driver:location',
              eventPayload
            );
          }
          io.to('admins').emit('driver:location', eventPayload);
        } catch (err) {
          console.error('[server] Error handling driver:location:', err.message);
        }
      });


      socket.on('disconnect', () => {
        console.log('🔴 Client disconnected:', socket.id);

      });
    });

    server.listen(PORT, () => {
      console.log(`🚀 Server is running on port ${PORT}`);
    });
  } catch (err) {

    console.error('Server startup failed:', err);

    process.exit(1);
  }
})();
