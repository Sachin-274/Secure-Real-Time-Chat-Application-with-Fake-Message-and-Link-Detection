const crypto = require("crypto");

const Group = require("../models/Group");
const { findMember } = require("../services/historyAccess");
const { postSystemMessage } = require("../services/realtime");
const registerCallHandlers = require("./calls");

/**
 * GROUP VOICE / VIDEO CALLS
 * Mesh WebRTC: every participant connects directly to every other
 * participant. The server only relays the handshake and tells group members
 * that a call is running, so it works well for small groups.
 *
 *   me -> gcall:start  { groupId, type }      starts (or joins) the call
 *   me -> gcall:join   { groupId }
 *   me <- gcall:joined { callId, groupId, type, peers:[{userId,name,...}] }
 *   all<- gcall:peer-joined / gcall:peer-left
 *   a <-> b gcall:signal { callId, to, data }  (offer / answer / ICE)
 *   me -> gcall:state  { callId, muted, camOff }
 *   me -> gcall:leave  { callId }
 *   members <- gcall:started | gcall:updated | gcall:ended (banner in the chat)
 */

const MAX_VOICE = Math.max(
  2,
  Math.min(Number(process.env.GROUP_CALL_MAX_VOICE) || 8, 16)
);
const MAX_VIDEO = Math.max(
  2,
  Math.min(Number(process.env.GROUP_CALL_MAX_VIDEO) || 6, 12)
);

const byGroup = new Map(); // groupId -> call
const byId = new Map(); // callId -> call
const userCall = new Map(); // userId -> callId

const limitFor = (type) => (type === "video" ? MAX_VIDEO : MAX_VOICE);
const label = (type) => (type === "video" ? "video" : "voice");

const summary = (call) => ({
  callId: call.id,
  groupId: call.groupId,
  groupName: call.groupName,
  type: call.type,
  startedBy: call.startedBy,
  startedByName: call.startedByName,
  startedAt: call.startedAt,
  limit: limitFor(call.type),
  participants: [...call.participants.entries()].map(
    ([userId, p]) => ({ userId, name: p.name })
  )
});

const tellMembers = (io, call, event, payload) => {
  call.memberIds.forEach((id) => io.to(id).emit(event, payload));
};

const isInGroupCall = (userId) => userCall.has(String(userId));

const busy = (userId) =>
  isInGroupCall(userId) ||
  (registerCallHandlers.isInCall &&
    registerCallHandlers.isInCall(userId));

const formatLength = (ms) => {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
};

const endCall = async (io, call) => {
  if (!byId.has(call.id)) return;

  byId.delete(call.id);
  byGroup.delete(call.groupId);
  call.participants.forEach((_, userId) => userCall.delete(userId));

  tellMembers(io, call, "gcall:ended", {
    callId: call.id,
    groupId: call.groupId
  });

  try {
    const group = await Group.findById(call.groupId);

    if (group) {
      await postSystemMessage(
        io,
        group,
        call.startedBy,
        `📞 Group ${label(call.type)} call ended · ${formatLength(
          Date.now() - call.startedAt
        )}`
      );
    }
  } catch (error) {
    console.error("Group call log failed:", error.message);
  }
};

const removeParticipant = (io, call, userId) => {
  if (!call.participants.has(userId)) return;

  call.participants.delete(userId);
  userCall.delete(userId);

  call.participants.forEach((p) =>
    io.to(p.socketId).emit("gcall:peer-left", {
      callId: call.id,
      userId
    })
  );

  if (call.participants.size === 0) {
    endCall(io, call);
  } else {
    tellMembers(io, call, "gcall:updated", summary(call));
  }
};

const registerGroupCallHandlers = (io, socket) => {
  const me = socket.userId;

  const fail = (groupId, reason) =>
    socket.emit("gcall:failed", { groupId, reason });

  // is this socket the one that sits in the call?
  const myCall = (callId) => {
    const call = byId.get(callId);
    if (!call) return null;

    const mine = call.participants.get(me);
    return mine && mine.socketId === socket.id ? call : null;
  };

  const joinCall = async (groupId, type, creating) => {
    if (busy(me)) return fail(groupId, "busy");

    const group = await Group.findById(groupId).select(
      "name members.user members.role createdAt"
    );

    const member = group && findMember(group, me);

    if (!member) return fail(groupId, "not-member");

    let call = byGroup.get(String(group._id));

    // nobody is calling yet -> this person starts it
    if (!call) {
      if (!["voice", "video"].includes(type)) return;

      call = {
        id: crypto.randomUUID(),
        groupId: String(group._id),
        groupName: group.name,
        type,
        startedBy: me,
        startedByName: socket.userName,
        startedAt: Date.now(),
        participants: new Map(),
        memberIds: []
      };

      byGroup.set(call.groupId, call);
      byId.set(call.id, call);

      creating = true;
    }

    if (call.participants.size >= limitFor(call.type)) {
      return fail(groupId, "full");
    }

    // current group members (people may have joined / left since)
    call.memberIds = group.members.map((m) =>
      (m.user._id || m.user).toString()
    );

    const peers = [...call.participants.entries()].map(
      ([userId, p]) => ({
        userId,
        name: p.name,
        muted: p.muted,
        camOff: p.camOff
      })
    );

    call.participants.set(me, {
      socketId: socket.id,
      name: socket.userName,
      muted: false,
      camOff: false
    });

    userCall.set(me, call.id);

    // tell the joiner who is already there (the joiner makes the offers)
    socket.emit("gcall:joined", {
      callId: call.id,
      groupId: call.groupId,
      groupName: call.groupName,
      type: call.type,
      startedAt: call.startedAt,
      limit: limitFor(call.type),
      peers
    });

    peers.forEach((peer) => {
      const p = call.participants.get(peer.userId);
      io.to(p.socketId).emit("gcall:peer-joined", {
        callId: call.id,
        userId: me,
        name: socket.userName
      });
    });

    if (creating) {
      // ring everybody else in the group
      call.memberIds
        .filter((id) => id !== me)
        .forEach((id) =>
          io.to(id).emit("gcall:started", summary(call))
        );

      try {
        await postSystemMessage(
          io,
          group,
          me,
          `📞 ${socket.userName} started a group ${label(
            call.type
          )} call`
        );
      } catch (error) {
        console.error("Group call log failed:", error.message);
      }
    } else {
      tellMembers(io, call, "gcall:updated", summary(call));
    }
  };

  socket.on("gcall:start", async ({ groupId, type } = {}) => {
    try {
      if (!groupId) return;
      await joinCall(String(groupId), type, false);
    } catch (error) {
      console.error("gcall:start", error.message);
      fail(groupId, "error");
    }
  });

  socket.on("gcall:join", async ({ groupId } = {}) => {
    try {
      if (!groupId) return;
      await joinCall(String(groupId), null, false);
    } catch (error) {
      console.error("gcall:join", error.message);
      fail(groupId, "error");
    }
  });

  socket.on("gcall:signal", ({ callId, to, data } = {}) => {
    const call = myCall(callId);
    if (!call || !data || !to) return;

    const target = call.participants.get(String(to));
    if (!target) return;

    io.to(target.socketId).emit("gcall:signal", {
      callId,
      from: me,
      data
    });
  });

  socket.on("gcall:state", ({ callId, muted, camOff } = {}) => {
    const call = myCall(callId);
    if (!call) return;

    const mine = call.participants.get(me);
    mine.muted = !!muted;
    mine.camOff = !!camOff;

    call.participants.forEach((p, userId) => {
      if (userId !== me) {
        io.to(p.socketId).emit("gcall:state", {
          callId,
          userId,
          muted: mine.muted,
          camOff: mine.camOff
        });
      }
    });
  });

  socket.on("gcall:leave", ({ callId } = {}) => {
    const call = myCall(callId);
    if (call) removeParticipant(io, call, me);
  });

  // the client asks which calls are running in its groups (page load / reconnect)
  socket.on("gcall:sync", () => {
    const running = [];

    byId.forEach((call) => {
      if (call.memberIds.includes(me) && !call.participants.has(me)) {
        running.push(summary(call));
      }
    });

    socket.emit("gcall:active", running);
  });

  // closing the tab / losing the connection = leaving the call
  socket.on("disconnect", () => {
    const callId = userCall.get(me);
    const call = callId && byId.get(callId);

    if (call && call.participants.get(me)?.socketId === socket.id) {
      removeParticipant(io, call, me);
    }
  });
};

registerGroupCallHandlers.isInGroupCall = isInGroupCall;

module.exports = registerGroupCallHandlers;
