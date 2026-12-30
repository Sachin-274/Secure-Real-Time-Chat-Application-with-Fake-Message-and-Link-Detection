const mongoose = require("mongoose");
const crypto = require("crypto");

const Group = require("../models/Group");
const User = require("../models/User");
const Message = require("../models/Message");

const {
  findMember,
  grantHistory,
  applyJoinPolicy,
  visibleFilter,
  countHidden,
  previewWindow
} = require("../services/historyAccess");

const {
  idOf,
  emitToUsers,
  postSystemMessage,
  populateGroup,
  shapeGroup,
  emitGroupUpdate,
  adminIds
} = require("../services/realtime");

const { removeUpload } = require("../middleware/upload");
const { purgeFiles } = require("../services/attachments");

const ok = (id) => mongoose.isValidObjectId(id);

// Load a group and make sure the caller belongs to it
const loadForMember = async (req, res) => {
  if (!ok(req.params.id)) {
    res.status(404).json({ message: "Group not found" });
    return null;
  }

  const group = await Group.findById(req.params.id);

  if (!group) {
    res.status(404).json({ message: "Group not found" });
    return null;
  }

  const member = findMember(group, req.user._id);

  if (!member) {
    res
      .status(403)
      .json({ message: "You are not in this group" });
    return null;
  }

  return { group, member };
};

const loadForAdmin = async (req, res) => {
  const ctx = await loadForMember(req, res);
  if (!ctx) return null;

  if (ctx.member.role !== "admin") {
    res
      .status(403)
      .json({ message: "Only group admins can do this" });
    return null;
  }

  return ctx;
};

const fail = (res, error, message) => {
  console.error(message, error);
  res.status(500).json({ message, error: error.message });
};

const joinRooms = (io, userIds, groupId) => {
  userIds.forEach((id) =>
    io.in(idOf(id)).socketsJoin(`group:${groupId}`)
  );
};

// ---------------- CREATE ----------------

exports.createGroup = async (req, res) => {
  try {
    const {
      name,
      description,
      emoji,
      color,
      memberIds = [],
      historyPolicy,
      onlyAdminsCanPost
    } = req.body;

    if (!name || !name.trim()) {
      return res
        .status(400)
        .json({ message: "Group name is required" });
    }

    const wanted = [
      ...new Set(
        memberIds
          .filter(ok)
          .map(String)
          .filter((id) => id !== req.user._id.toString())
      )
    ];

    const existing = await User.find({
      _id: { $in: wanted }
    }).select("_id");

    const now = new Date();

    const group = await Group.create({
      name: name.trim(),
      description: description || "",
      emoji: emoji || "👥",
      color: color || "#6366f1",
      createdBy: req.user._id,
      historyPolicy: ["ask", "always", "never"].includes(
        historyPolicy
      )
        ? historyPolicy
        : "ask",
      onlyAdminsCanPost: !!onlyAdminsCanPost,
      members: [
        {
          user: req.user._id,
          role: "admin",
          joinedAt: now,
          historyFrom: now,
          lastReadAt: now
        },
        ...existing.map((u) => ({
          user: u._id,
          role: "member",
          joinedAt: now,
          historyFrom: now,
          lastReadAt: now
        }))
      ]
    });

    const io = req.app.get("io");
    const everyone = group.members.map((m) => m.user);

    joinRooms(io, everyone, group._id);

    await postSystemMessage(
      io,
      group,
      req.user._id,
      `${req.user.name} created the group "${group.name}"`
    );

    await populateGroup(group);

    // tell everyone else it exists
    group.members.forEach((m) => {
      const id = idOf(m.user);
      if (id !== req.user._id.toString()) {
        io.to(id).emit("groupAdded", shapeGroup(group, id));
      }
    });

    res
      .status(201)
      .json(shapeGroup(group, req.user._id));
  } catch (error) {
    fail(res, error, "Group creation failed");
  }
};

// ---------------- READ ----------------

exports.getMyGroups = async (req, res) => {
  try {
    const me = req.user._id;

    const groups = await Group.find({
      "members.user": me
    }).populate(
      "members.user",
      "name profileImage isOnline lastSeen"
    );

    const result = await Promise.all(
      groups.map(async (group) => {
        const member = findMember(group, me);
        const base = visibleFilter(group, member);

        const since =
          new Date(member.lastReadAt) >
          new Date(member.historyFrom)
            ? member.lastReadAt
            : member.historyFrom;

        const [last, unread] = await Promise.all([
          Message.findOne(base)
            .sort({ createdAt: -1 })
            .populate("sender", "name"),

          Message.countDocuments({
            ...base,
            createdAt: { $gt: since },
            sender: { $ne: me },
            messageType: { $ne: "system" }
          })
        ]);

        return {
          ...shapeGroup(group, me),
          unread,
          lastMessage: last
            ? {
                text: last.isDeleted ? "" : last.text,
                isDeleted: last.isDeleted,
                messageType: last.messageType,
                senderName: last.sender?.name || "",
                createdAt: last.createdAt
              }
            : null
        };
      })
    );

    result.sort(
      (a, b) =>
        new Date(b.lastMessage?.createdAt || b.createdAt) -
        new Date(a.lastMessage?.createdAt || a.createdAt)
    );

    res.json(result);
  } catch (error) {
    fail(res, error, "Unable to load groups");
  }
};

exports.getGroup = async (req, res) => {
  try {
    const ctx = await loadForMember(req, res);
    if (!ctx) return;

    await populateGroup(ctx.group);

    res.json(shapeGroup(ctx.group, req.user._id));
  } catch (error) {
    fail(res, error, "Unable to load group");
  }
};

exports.markRead = async (req, res) => {
  try {
    const ctx = await loadForMember(req, res);
    if (!ctx) return;

    await Group.updateOne(
      {
        _id: ctx.group._id,
        "members.user": req.user._id
      },
      { $set: { "members.$.lastReadAt": new Date() } }
    );

    res.json({ message: "Marked as read" });
  } catch (error) {
    fail(res, error, "Unable to update group");
  }
};

// ---------------- UPDATE (admin) ----------------

exports.updateGroup = async (req, res) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    const { group } = ctx;
    const b = req.body;

    if (typeof b.name === "string" && b.name.trim()) {
      group.name = b.name.trim();
    }
    if (typeof b.description === "string") {
      group.description = b.description;
    }
    if (typeof b.emoji === "string" && b.emoji) {
      group.emoji = b.emoji;
    }
    if (typeof b.color === "string" && b.color) {
      group.color = b.color;
    }
    if (["ask", "always", "never"].includes(b.historyPolicy)) {
      group.historyPolicy = b.historyPolicy;
    }
    if (typeof b.onlyAdminsCanPost === "boolean") {
      group.onlyAdminsCanPost = b.onlyAdminsCanPost;
    }

    await group.save();

    const io = req.app.get("io");
    await emitGroupUpdate(io, group);

    res.json(shapeGroup(group, req.user._id));
  } catch (error) {
    fail(res, error, "Unable to update group");
  }
};

// ---------------- GROUP PHOTO (Module 3) ----------------

// runs BEFORE the upload so non-admins can't write files to the server
exports.adminGate = async (req, res, next) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    req.groupCtx = ctx;
    next();
  } catch (error) {
    fail(res, error, "Unable to check permissions");
  }
};

const announcePhoto = async (req, group, text) => {
  const io = req.app.get("io");

  // ?silent=1 is used while the group is being created
  if (req.query.silent !== "1") {
    await postSystemMessage(io, group, req.user._id, text);
  }

  await emitGroupUpdate(io, group);
};

exports.uploadPhoto = async (req, res) => {
  try {
    const { group } = req.groupCtx;

    if (!req.file) {
      return res
        .status(400)
        .json({ message: "Please choose an image" });
    }

    const previous = group.photo;

    group.photo = `/uploads/${req.file.filename}`;
    await group.save();

    removeUpload(previous);

    await announcePhoto(
      req,
      group,
      `📷 ${req.user.name} changed the group photo`
    );

    res.json(shapeGroup(group, req.user._id));
  } catch (error) {
    fail(res, error, "Unable to save group photo");
  }
};

exports.removePhoto = async (req, res) => {
  try {
    const { group } = req.groupCtx;

    const previous = group.photo;

    group.photo = "";
    await group.save();

    removeUpload(previous);

    await announcePhoto(
      req,
      group,
      `📷 ${req.user.name} removed the group photo`
    );

    res.json(shapeGroup(group, req.user._id));
  } catch (error) {
    fail(res, error, "Unable to remove group photo");
  }
};

exports.regenerateInvite = async (req, res) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    ctx.group.inviteCode = crypto
      .randomBytes(5)
      .toString("hex");

    await ctx.group.save();

    await emitGroupUpdate(req.app.get("io"), ctx.group);

    res.json({ inviteCode: ctx.group.inviteCode });
  } catch (error) {
    fail(res, error, "Unable to reset invite link");
  }
};

// ---------------- MEMBERS ----------------

/**
 * Admin adds people. The admin can decide, right here, how much of the
 * previous chat the newcomers get:
 *   history: { mode: "none" | "all" | "days" | "since", days?, since? }
 * If no choice is sent, the group's default policy applies.
 */
exports.addMembers = async (req, res) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    const { group } = ctx;
    const { userIds = [], history } = req.body;

    const already = new Set(
      group.members.map((m) => idOf(m.user))
    );

    const wanted = [
      ...new Set(userIds.filter(ok).map(String))
    ].filter((id) => !already.has(id));

    const users = await User.find({
      _id: { $in: wanted }
    }).select("_id name");

    if (users.length === 0) {
      return res.status(400).json({
        message: "No new valid users to add"
      });
    }

    const now = new Date();

    for (const user of users) {
      group.members.push({
        user: user._id,
        role: "member",
        joinedAt: now,
        historyFrom: now,
        lastReadAt: now
      });

      const member =
        group.members[group.members.length - 1];

      if (history && history.mode) {
        grantHistory(group, user._id, req.user._id, history);
      } else {
        applyJoinPolicy(group, member);
      }
    }

    await group.save();

    const io = req.app.get("io");
    const newIds = users.map((u) => u._id);

    joinRooms(io, newIds, group._id);

    const shared =
      history && history.mode && history.mode !== "none";

    await postSystemMessage(
      io,
      group,
      req.user._id,
      `${req.user.name} added ${users
        .map((u) => u.name)
        .join(", ")}${
        shared ? " and shared the earlier chat" : ""
      }`
    );

    await populateGroup(group);

    const newSet = new Set(newIds.map(idOf));

    group.members.forEach((m) => {
      const id = idOf(m.user);
      io.to(id).emit(
        newSet.has(id) ? "groupAdded" : "groupUpdated",
        shapeGroup(group, id)
      );
    });

    res.json(shapeGroup(group, req.user._id));
  } catch (error) {
    fail(res, error, "Unable to add members");
  }
};

// Join through an invite code / link
exports.joinByInvite = async (req, res) => {
  try {
    const group = await Group.findOne({
      inviteCode: req.params.code
    });

    if (!group) {
      return res
        .status(404)
        .json({ message: "Invite link is invalid or expired" });
    }

    const io = req.app.get("io");

    if (findMember(group, req.user._id)) {
      await populateGroup(group);
      return res.json({
        alreadyMember: true,
        group: shapeGroup(group, req.user._id)
      });
    }

    const now = new Date();

    group.members.push({
      user: req.user._id,
      role: "member",
      joinedAt: now,
      historyFrom: now,
      lastReadAt: now
    });

    const member = group.members[group.members.length - 1];
    const needsDecision = applyJoinPolicy(group, member);

    await group.save();

    joinRooms(io, [req.user._id], group._id);

    await postSystemMessage(
      io,
      group,
      req.user._id,
      `${req.user.name} joined using the invite link`
    );

    await emitGroupUpdate(io, group);

    if (needsDecision) {
      emitToUsers(io, adminIds(group), "historyRequested", {
        groupId: group._id,
        groupName: group.name,
        userId: req.user._id,
        userName: req.user.name,
        reason: "joined"
      });
    }

    res.status(201).json({
      alreadyMember: false,
      group: shapeGroup(group, req.user._id)
    });
  } catch (error) {
    fail(res, error, "Unable to join group");
  }
};

exports.setRole = async (req, res) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    const { group } = ctx;
    const { role } = req.body;

    if (!["admin", "member"].includes(role)) {
      return res.status(400).json({ message: "Invalid role" });
    }

    const target = findMember(group, req.params.userId);

    if (!target) {
      return res.status(404).json({ message: "Member not found" });
    }

    if (
      target.role === "admin" &&
      role === "member" &&
      group.members.filter((m) => m.role === "admin").length ===
        1
    ) {
      return res.status(400).json({
        message: "A group needs at least one admin"
      });
    }

    target.role = role;
    await group.save();

    await emitGroupUpdate(req.app.get("io"), group);

    res.json(shapeGroup(group, req.user._id));
  } catch (error) {
    fail(res, error, "Unable to change role");
  }
};

// Admin removes someone, or a member removes themselves (leave)
exports.removeMember = async (req, res) => {
  try {
    const ctx = await loadForMember(req, res);
    if (!ctx) return;

    const { group } = ctx;
    const me = req.user._id.toString();
    const targetId = req.params.userId;
    const leaving = targetId === me;

    if (!leaving && ctx.member.role !== "admin") {
      return res.status(403).json({
        message: "Only group admins can remove members"
      });
    }

    const target = findMember(group, targetId);

    if (!target) {
      return res.status(404).json({ message: "Member not found" });
    }

    const io = req.app.get("io");

    const targetUser = await User.findById(targetId).select(
      "name"
    );

    group.members = group.members.filter(
      (m) => idOf(m.user) !== targetId
    );

    // last member out -> delete everything
    if (group.members.length === 0) {
      await purgeFiles({ group: group._id });
      await Message.deleteMany({ group: group._id });
      await group.deleteOne();

      io.in(targetId).socketsLeave(`group:${group._id}`);

      io.to(targetId).emit("groupRemoved", {
        groupId: group._id,
        reason: "left"
      });

      return res.json({ message: "Group deleted" });
    }

    // never leave a group without an admin
    if (!group.members.some((m) => m.role === "admin")) {
      const oldest = [...group.members].sort(
        (a, b) => new Date(a.joinedAt) - new Date(b.joinedAt)
      )[0];
      oldest.role = "admin";
    }

    await group.save();

    io.in(targetId).socketsLeave(`group:${group._id}`);

    io.to(targetId).emit("groupRemoved", {
      groupId: group._id,
      reason: leaving ? "left" : "removed"
    });

    await postSystemMessage(
      io,
      group,
      req.user._id,
      leaving
        ? `${targetUser?.name || "A member"} left the group`
        : `${req.user.name} removed ${
            targetUser?.name || "a member"
          }`
    );

    await emitGroupUpdate(io, group);

    res.json({ message: leaving ? "You left the group" : "Member removed" });
  } catch (error) {
    fail(res, error, "Unable to remove member");
  }
};

exports.deleteGroup = async (req, res) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    const { group } = ctx;
    const io = req.app.get("io");
    const ids = group.members.map((m) => idOf(m.user));

    await purgeFiles({ group: group._id });
    await Message.deleteMany({ group: group._id });
    await group.deleteOne();

    removeUpload(group.photo);

    ids.forEach((id) =>
      io.in(id).socketsLeave(`group:${group._id}`)
    );

    emitToUsers(io, ids, "groupRemoved", {
      groupId: group._id,
      reason: "deleted"
    });

    res.json({ message: "Group deleted" });
  } catch (error) {
    fail(res, error, "Unable to delete group");
  }
};

// =====================================================
//  HISTORY ACCESS
// =====================================================

// Admin: open / narrow / close a member's window into the past
exports.grantMemberHistory = async (req, res) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    const { group } = ctx;
    const targetId = req.params.userId;

    if (!findMember(group, targetId)) {
      return res.status(404).json({ message: "Member not found" });
    }

    const target = await User.findById(targetId).select("name");

    try {
      grantHistory(group, targetId, req.user._id, req.body);
    } catch (err) {
      return res.status(400).json({ message: err.message });
    }

    await group.save();

    const io = req.app.get("io");
    const mode = req.body.mode;

    // Transparent to the whole group: everyone can see history was shared
    if (mode && mode !== "none") {
      await postSystemMessage(
        io,
        group,
        req.user._id,
        `${req.user.name} shared earlier chat history with ${
          target?.name || "a member"
        }`
      );
    }

    // the member's client reloads the conversation
    io.to(targetId).emit("historyUpdated", {
      groupId: group._id,
      mode: mode || "none"
    });

    await emitGroupUpdate(io, group);

    res.json(shapeGroup(group, req.user._id));
  } catch (error) {
    fail(res, error, "Unable to update history access");
  }
};

// Admin: "if I share this, how many messages would they get?"
exports.previewMemberHistory = async (req, res) => {
  try {
    const ctx = await loadForAdmin(req, res);
    if (!ctx) return;

    const target = findMember(ctx.group, req.params.userId);

    if (!target) {
      return res.status(404).json({ message: "Member not found" });
    }

    const { mode, days, since } = req.query;

    const result = await previewWindow(
      ctx.group,
      target,
      { mode, days, since }
    );

    res.json(result);
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Member: "please let me see the earlier messages"
exports.requestHistory = async (req, res) => {
  try {
    const ctx = await loadForMember(req, res);
    if (!ctx) return;

    const { group, member } = ctx;

    const hidden = await countHidden(group, member);

    if (hidden === 0) {
      return res.status(400).json({
        message: "There are no earlier messages to request"
      });
    }

    if (member.historyPending) {
      return res.json({ message: "Request already sent" });
    }

    member.historyPending = true;
    await group.save();

    const io = req.app.get("io");

    emitToUsers(io, adminIds(group), "historyRequested", {
      groupId: group._id,
      groupName: group.name,
      userId: req.user._id,
      userName: req.user.name,
      reason: "requested"
    });

    await emitGroupUpdate(io, group);

    res.json({ message: "Request sent to the group admins" });
  } catch (error) {
    fail(res, error, "Unable to send request");
  }
};
