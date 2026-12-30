const Message = require("../models/Message");
const User = require("../models/User");

const { isOnline } = require("./presence");
const {
  populateMessage,
  emitToUsers
} = require("../services/realtime");

/**
 * Module 1 - voice / video call signalling.
 * The audio and video themselves travel peer-to-peer (WebRTC); the server
 * only relays the handshake and keeps a call log in the chat.
 *
 *   caller  -> call:invite   { to, type, callId }
 *   callee  <- call:incoming { callId, from, fromName, type }
 *   callee  -> call:accept | call:reject { callId }
 *   both    <-> call:signal  { callId, data }   (offer / answer / ICE)
 *   either  -> call:end      { callId }
 */

const RING_TIMEOUT = 45000;

const calls = new Map(); // callId -> call
const inCall = new Map(); // userId -> callId

const logCall = async (io, call, text) => {
  try {
    const created = await Message.create({
      sender: call.caller,
      receiver: call.callee,
      messageType: "call",
      text,
      duration: call.startedAt
        ? Math.round((Date.now() - call.startedAt) / 1000)
        : 0,
      meta: { callType: call.type },
      isDelivered: true
    });

    const populated = await populateMessage(
      Message.findById(created._id)
    );

    emitToUsers(
      io,
      [call.caller, call.callee],
      "newMessage",
      populated
    );
  } catch (error) {
    console.error("Call log failed:", error.message);
  }
};

const finish = (io, call, reason, logText) => {
  if (!calls.has(call.id)) return;

  clearTimeout(call.timer);
  calls.delete(call.id);
  inCall.delete(call.caller);
  inCall.delete(call.callee);

  [call.caller, call.callee].forEach((id) =>
    io.to(id).emit("call:ended", { callId: call.id, reason })
  );

  if (logText) logCall(io, call, logText);
};

const label = (type) => (type === "video" ? "video" : "voice");

const registerCallHandlers = (io, socket) => {
  const me = socket.userId;

  socket.on("call:invite", async ({ to, type, callId } = {}) => {
    try {
      if (!to || !callId || !["voice", "video"].includes(type)) return;

      const peer = String(to);

      if (peer === me) return;

      if (!isOnline(peer)) {
        return socket.emit("call:failed", {
          callId,
          reason: "offline"
        });
      }

      // lazy require: groupCalls also needs this file
      const { isInGroupCall } = require("./groupCalls");

      if (
        inCall.has(me) ||
        inCall.has(peer) ||
        isInGroupCall(me) ||
        isInGroupCall(peer)
      ) {
        return socket.emit("call:failed", {
          callId,
          reason: "busy"
        });
      }

      const exists = await User.exists({ _id: peer });
      if (!exists) return;

      const call = {
        id: callId,
        caller: me,
        callee: peer,
        type,
        startedAt: null,
        timer: null
      };

      call.timer = setTimeout(() => {
        finish(
          io,
          call,
          "missed",
          `Missed ${label(type)} call`
        );
      }, RING_TIMEOUT);

      calls.set(callId, call);
      inCall.set(me, callId);
      inCall.set(peer, callId);

      io.to(peer).emit("call:incoming", {
        callId,
        from: me,
        fromName: socket.userName,
        type
      });
    } catch (error) {
      console.error("call:invite", error.message);
    }
  });

  const mine = (callId) => {
    const call = calls.get(callId);
    if (!call) return null;
    if (call.caller !== me && call.callee !== me) return null;
    return call;
  };

  socket.on("call:accept", ({ callId } = {}) => {
    const call = mine(callId);
    if (!call || call.callee !== me || call.startedAt) return;

    clearTimeout(call.timer);
    call.startedAt = Date.now();

    io.to(call.caller).emit("call:accepted", { callId });
  });

  socket.on("call:reject", ({ callId } = {}) => {
    const call = mine(callId);
    if (!call || call.callee !== me || call.startedAt) return;

    finish(io, call, "rejected", `Declined ${label(call.type)} call`);
  });

  socket.on("call:signal", ({ callId, data } = {}) => {
    const call = mine(callId);
    if (!call || !data) return;

    const other = call.caller === me ? call.callee : call.caller;
    io.to(other).emit("call:signal", { callId, data });
  });

  socket.on("call:end", ({ callId } = {}) => {
    const call = mine(callId);
    if (!call) return;

    if (!call.startedAt) {
      // caller hung up while it was still ringing
      finish(io, call, "cancelled", `Missed ${label(call.type)} call`);
      return;
    }

    finish(io, call, "ended", `${label(call.type)} call`.replace(
      /^./,
      (c) => c.toUpperCase()
    ));
  });

  // closing the tab hangs up
  socket.on("disconnect", () => {
    const callId = inCall.get(me);
    if (!callId || isOnline(me)) return;

    const call = calls.get(callId);
    if (call) {
      finish(
        io,
        call,
        "ended",
        call.startedAt
          ? `${label(call.type)} call`.replace(/^./, (c) =>
              c.toUpperCase()
            )
          : `Missed ${label(call.type)} call`
      );
    }
  });
};

// lets the group-call module ask "is this person on a one-to-one call?"
registerCallHandlers.isInCall = (userId) =>
  inCall.has(String(userId));

module.exports = registerCallHandlers;
