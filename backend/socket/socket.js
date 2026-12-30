const jwt = require("jsonwebtoken");

const User = require("../models/User");
const Group = require("../models/Group");

const { addSocket, removeSocket } = require("./presence");
const registerCallHandlers = require("./calls");
const registerGroupCallHandlers = require("./groupCalls");

/**
 * Sockets are authenticated with the same JWT as the REST API.
 * The user id always comes from the verified token — never from the client —
 * so nobody can join someone else's room or type "as" someone else.
 *
 * Rooms:
 *   <userId>        personal room (DMs, group events, notifications)
 *   group:<groupId> typing indicators for a group
 *
 * Messages, edits, reactions and read receipts are emitted by the REST
 * controllers (they know who is allowed to see what).
 */
const initializeSocket = (io) => {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;

      if (!token) {
        return next(new Error("Not authorized"));
      }

      const decoded = jwt.verify(
        token,
        process.env.JWT_SECRET
      );

      const user = await User.findById(decoded.id).select(
        "_id name +passwordChangedAt"
      );

      if (!user) {
        return next(new Error("User not found"));
      }

      if (
        user.passwordChangedAt &&
        decoded.iat <
          Math.floor(user.passwordChangedAt.getTime() / 1000)
      ) {
        return next(new Error("Invalid or expired token"));
      }

      socket.userId = user._id.toString();
      socket.userName = user.name;

      next();
    } catch (error) {
      next(new Error("Invalid or expired token"));
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.userId;

    // ---------- typing ----------

    socket.on("typing", ({ receiverId, groupId } = {}) => {
      if (groupId) {
        const room = `group:${groupId}`;

        // only members (sockets that joined the room) may type into it
        if (!socket.rooms.has(room)) return;

        socket.to(room).emit("typing", {
          senderId: userId,
          senderName: socket.userName,
          groupId
        });
      } else if (receiverId) {
        io.to(receiverId.toString()).emit("typing", {
          senderId: userId
        });
      }
    });

    socket.on("stopTyping", ({ receiverId, groupId } = {}) => {
      if (groupId) {
        const room = `group:${groupId}`;
        if (!socket.rooms.has(room)) return;

        socket.to(room).emit("stopTyping", {
          senderId: userId,
          groupId
        });
      } else if (receiverId) {
        io.to(receiverId.toString()).emit("stopTyping", {
          senderId: userId
        });
      }
    });

    // ---------- voice / video calls ----------

    registerCallHandlers(io, socket);
    registerGroupCallHandlers(io, socket);

    // ---------- disconnect ----------

    socket.on("disconnect", async () => {
      try {
        const remaining = removeSocket(userId, socket.id);

        // still connected in another tab -> stay online
        if (remaining > 0) return;

        const lastSeen = new Date();

        await User.findByIdAndUpdate(userId, {
          isOnline: false,
          lastSeen
        });

        io.emit("userStatus", {
          userId,
          isOnline: false,
          lastSeen
        });
      } catch (error) {
        console.error("Disconnect error:", error.message);
      }
    });

    // ---------- setup (after handlers are registered) ----------

    (async () => {
      try {
        socket.join(userId);

        const groups = await Group.find({
          "members.user": userId
        }).select("_id");

        groups.forEach((g) => socket.join(`group:${g._id}`));

        const count = addSocket(userId, socket.id);

        // first tab/device -> announce that the user is online
        if (count === 1) {
          await User.findByIdAndUpdate(userId, {
            isOnline: true,
            lastSeen: null
          });

          io.emit("userStatus", {
            userId,
            isOnline: true
          });
        }
      } catch (error) {
        console.error("Socket setup error:", error.message);
      }
    })();
  });
};

module.exports = initializeSocket;
