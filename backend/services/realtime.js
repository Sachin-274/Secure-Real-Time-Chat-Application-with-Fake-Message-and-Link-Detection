const Message = require("../models/Message");
const {
  maskForViewer,
  findMember
} = require("./historyAccess");

const idOf = (v) => (v && v._id ? v._id : v).toString();

// ---------- messages ----------

const populateMessage = (query) =>
  query
    .populate("sender", "name profileImage")
    .populate("receiver", "name profileImage")
    .populate({
      path: "replyTo",
      select:
        "text sender createdAt isDeleted messageType",
      populate: { path: "sender", select: "name" }
    })
    .populate("reactions.user", "name");

const emitToUsers = (io, userIds, event, payload) => {
  [...new Set(userIds.map(idOf))].forEach((id) =>
    io.to(id).emit(event, payload)
  );
};

/**
 * Send a group event to every member, one by one, so each payload can be
 * masked for that viewer's history window (see maskForViewer).
 */
const broadcastToGroup = (io, group, event, message) => {
  group.members.forEach((member) => {
    io.to(idOf(member.user)).emit(
      event,
      maskForViewer(message, member)
    );
  });
};

const postSystemMessage = async (
  io,
  group,
  actorId,
  text
) => {
  const created = await Message.create({
    sender: actorId,
    group: group._id,
    text,
    messageType: "system"
  });

  const populated = await populateMessage(
    Message.findById(created._id)
  );

  broadcastToGroup(io, group, "groupMessage", populated);

  return populated;
};

// ---------- groups ----------

const populateGroup = async (group) => {
  await group.populate([
    {
      path: "members.user",
      select: "name profileImage isOnline lastSeen"
    },
    {
      path: "members.historyAccess.grantedBy",
      select: "name"
    }
  ]);
  return group;
};

/**
 * What a given viewer is allowed to know about a group.
 * Admins see every member's history window + the invite code;
 * regular members only see who is in the group and their own window.
 */
const shapeGroup = (group, viewerId) => {
  const obj = group.toObject();

  const mine = obj.members.find(
    (m) => idOf(m.user) === viewerId.toString()
  );

  const admin = !!mine && mine.role === "admin";

  const result = {
    _id: obj._id,
    name: obj.name,
    description: obj.description,
    emoji: obj.emoji,
    color: obj.color,
    photo: obj.photo || "",
    createdBy: obj.createdBy,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
    historyPolicy: obj.historyPolicy,
    onlyAdminsCanPost: obj.onlyAdminsCanPost,
    memberCount: obj.members.length,
    myRole: mine ? mine.role : null,
    me: mine
      ? {
          joinedAt: mine.joinedAt,
          historyFrom: mine.historyFrom,
          historyAccess: mine.historyAccess,
          historyPending: mine.historyPending
        }
      : null
  };

  if (admin) {
    result.members = obj.members.map((m) => {
      const { lastReadAt, ...rest } = m;
      return rest;
    });
    result.inviteCode = obj.inviteCode;
    result.pendingHistoryCount = obj.members.filter(
      (m) => m.historyPending
    ).length;
  } else {
    result.members = obj.members.map((m) => ({
      user: m.user,
      role: m.role,
      joinedAt: m.joinedAt
    }));
  }

  return result;
};

// Push a fresh, per-viewer copy of the group to every member
const emitGroupUpdate = async (io, group) => {
  await populateGroup(group);
  group.members.forEach((member) => {
    io.to(idOf(member.user)).emit(
      "groupUpdated",
      shapeGroup(group, idOf(member.user))
    );
  });
};

const adminIds = (group) =>
  group.members
    .filter((m) => m.role === "admin")
    .map((m) => idOf(m.user));

module.exports = {
  idOf,
  populateMessage,
  emitToUsers,
  broadcastToGroup,
  postSystemMessage,
  populateGroup,
  shapeGroup,
  emitGroupUpdate,
  adminIds,
  findMember
};
