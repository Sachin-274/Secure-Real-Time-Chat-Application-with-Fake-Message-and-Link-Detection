const mongoose = require("mongoose");

const Message = require("../models/Message");
const Conversation = require("../models/Conversation");
const Group = require("../models/Group");

const { isOnline } = require("../socket/presence");

const { scanText } = require("../services/linkScanner");
const { checkOffline } = require("../services/offlineQueue");

const {
  findMember,
  visibleFilter,
  countHidden,
  maskForViewer
} = require("../services/historyAccess");

const {
  idOf,
  populateMessage,
  emitToUsers,
  broadcastToGroup
} = require("../services/realtime");

const { removePrivateFile } = require("../services/attachments");

const ok = (id) => mongoose.isValidObjectId(id);

const PAGE_SIZE = 50;

/**
 * Can this user see/touch this message? Returns the context needed to
 * broadcast follow-up events (edit / delete / reaction).
 */
const accessFor = async (message, userId) => {
  if (message.group) {
    const group = await Group.findById(message.group);
    if (!group) return null;

    const member = findMember(group, userId);
    if (!member) return null;

    // messages before the member's window are off limits
    if (
      new Date(message.createdAt) <
      new Date(member.historyFrom)
    ) {
      return null;
    }

    return { group, member };
  }

  const isParticipant =
    idOf(message.sender) === userId.toString() ||
    idOf(message.receiver) === userId.toString();

  return isParticipant ? { group: null, member: null } : null;
};

const broadcastUpdate = (io, message, ctx) => {
  if (ctx.group) {
    broadcastToGroup(io, ctx.group, "messageUpdated", message);
  } else {
    emitToUsers(
      io,
      [message.sender, message.receiver],
      "messageUpdated",
      message
    );
  }
};

// Validate that a reply target lives in the same conversation
const validReply = async (replyId, filter) => {
  if (!replyId) return null;
  if (!ok(replyId)) return false;

  const target = await Message.findOne({
    _id: replyId,
    ...filter
  });

  return target ? target._id : false;
};

// ---------------- DIRECT MESSAGES ----------------

exports.createConversation = async (req, res) => {
  try {
    const { userId } = req.body;

    if (!userId || !ok(userId)) {
      return res
        .status(400)
        .json({ message: "User ID is required" });
    }

    let conversation = await Conversation.findOne({
      participants: { $all: [req.user._id, userId] }
    });

    if (!conversation) {
      conversation = await Conversation.create({
        participants: [req.user._id, userId]
      });
    }

    const result = await Conversation.findById(
      conversation._id
    ).populate("participants", "-password");

    res.status(201).json(result);
  } catch (error) {
    res.status(500).json({
      message: "Conversation creation failed",
      error: error.message
    });
  }
};

exports.getMessages = async (req, res) => {
  try {
    const userId = req.params.userId;

    if (!ok(userId)) {
      return res.status(400).json({ message: "Invalid user" });
    }

    const messages = await populateMessage(
      Message.find({
        group: null,
        isScheduled: { $ne: true },
        $or: [
          { sender: req.user._id, receiver: userId },
          { sender: userId, receiver: req.user._id }
        ]
      }).sort({ createdAt: 1 })
    );

    res.json(messages);
  } catch (error) {
    res.status(500).json({
      message: "Unable to load messages",
      error: error.message
    });
  }
};

exports.sendMessage = async (req, res) => {
  try {
    const { receiver, text, replyTo } = req.body;

    if (!receiver || !ok(receiver)) {
      return res
        .status(400)
        .json({ message: "Receiver is required" });
    }

    if (!text || !text.trim()) {
      return res
        .status(400)
        .json({ message: "Message cannot be empty" });
    }

    const reply = await validReply(replyTo, {
      group: null,
      $or: [
        { sender: req.user._id, receiver },
        { sender: receiver, receiver: req.user._id }
      ]
    });

    if (reply === false) {
      return res
        .status(400)
        .json({ message: "Invalid message to reply to" });
    }

    // queued while offline? same message again? over the daily limit?
    const offline = await checkOffline(req);

    if (offline.error) {
      return res
        .status(offline.error.status)
        .json(offline.error.body);
    }

    if (offline.duplicate) {
      return res.json(
        await populateMessage(
          Message.findById(offline.duplicate._id)
        )
      );
    }

    // scan every link before it is delivered
    const scan = await scanText(text);

    const created = await Message.create({
      sender: req.user._id,
      receiver,
      text: text.trim(),
      messageType: "text",
      replyTo: reply,
      isDelivered: isOnline(receiver),
      isRead: false,
      linkScan: scan.links,
      securityStatus: scan.status,
      clientId: offline.clientId,
      offlineDay: offline.offlineDay
    });

    const populated = await populateMessage(
      Message.findById(created._id)
    );

    // real-time push (receiver + the sender's other tabs)
    emitToUsers(
      req.app.get("io"),
      [receiver, req.user._id],
      "newMessage",
      populated
    );

    res.status(201).json(populated);
  } catch (error) {
    res.status(500).json({
      message: "Message sending failed",
      error: error.message
    });
  }
};

exports.markAsRead = async (req, res) => {
  try {
    if (!ok(req.params.id)) {
      return res.status(404).json({ message: "Message not found" });
    }

    const message = await Message.findById(req.params.id);

    if (!message) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (
      !message.receiver ||
      message.receiver.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({ message: "Not allowed" });
    }

    message.isRead = true;
    message.isDelivered = true;
    await message.save();

    req.app
      .get("io")
      .to(message.sender.toString())
      .emit("messageRead", { messageId: message._id });

    res.json({ message: "Message marked as read" });
  } catch (error) {
    res.status(500).json({ message: "Unable to update message" });
  }
};

// Opening a chat marks everything they sent me as read
exports.markConversationRead = async (req, res) => {
  try {
    const otherId = req.params.userId;

    if (!ok(otherId)) {
      return res.status(400).json({ message: "Invalid user" });
    }

    const result = await Message.updateMany(
      {
        sender: otherId,
        receiver: req.user._id,
        group: null,
        isRead: false
      },
      { $set: { isRead: true, isDelivered: true } }
    );

    if (result.modifiedCount > 0) {
      req.app
        .get("io")
        .to(otherId.toString())
        .emit("conversationRead", {
          by: req.user._id
        });
    }

    res.json({ updated: result.modifiedCount });
  } catch (error) {
    res.status(500).json({ message: "Unable to update messages" });
  }
};

// ---------------- GROUP MESSAGES ----------------

/**
 * Newest page first (limit + optional `before` cursor for "load earlier").
 * Only returns messages inside the caller's history window.
 * `hiddenCount` tells the UI how many earlier messages are locked.
 */
exports.getGroupMessages = async (req, res) => {
  try {
    const { groupId } = req.params;

    if (!ok(groupId)) {
      return res.status(404).json({ message: "Group not found" });
    }

    const group = await Group.findById(groupId);
    const member = group && findMember(group, req.user._id);

    if (!member) {
      return res
        .status(403)
        .json({ message: "You are not in this group" });
    }

    const filter = visibleFilter(group, member);

    if (req.query.before) {
      const before = new Date(req.query.before);
      if (!Number.isNaN(before.getTime())) {
        filter.createdAt = {
          ...filter.createdAt,
          $lt: before
        };
      }
    }

    const limit = Math.min(
      Number(req.query.limit) || PAGE_SIZE,
      100
    );

    const page = await populateMessage(
      Message.find(filter)
        .sort({ createdAt: -1 })
        .limit(limit + 1)
    );

    const hasMore = page.length > limit;
    if (hasMore) page.pop();
    page.reverse();

    const firstLoad = !req.query.before;

    if (firstLoad) {
      await Group.updateOne(
        { _id: group._id, "members.user": req.user._id },
        { $set: { "members.$.lastReadAt": new Date() } }
      );
    }

    res.json({
      messages: page.map((m) => maskForViewer(m, member)),
      hasMore,
      hiddenCount: await countHidden(group, member),
      historyFrom: member.historyFrom,
      historyPending: member.historyPending
    });
  } catch (error) {
    res.status(500).json({
      message: "Unable to load group messages",
      error: error.message
    });
  }
};

exports.sendGroupMessage = async (req, res) => {
  try {
    const { groupId } = req.params;
    const { text, replyTo } = req.body;

    if (!ok(groupId)) {
      return res.status(404).json({ message: "Group not found" });
    }

    if (!text || !text.trim()) {
      return res
        .status(400)
        .json({ message: "Message cannot be empty" });
    }

    const group = await Group.findById(groupId);
    const member = group && findMember(group, req.user._id);

    if (!member) {
      return res
        .status(403)
        .json({ message: "You are not in this group" });
    }

    if (group.onlyAdminsCanPost && member.role !== "admin") {
      return res.status(403).json({
        message: "Only admins can post in this group"
      });
    }

    // can only reply to something the sender can actually see
    const reply = await validReply(replyTo, {
      group: group._id,
      createdAt: { $gte: member.historyFrom }
    });

    if (reply === false) {
      return res
        .status(400)
        .json({ message: "Invalid message to reply to" });
    }

    const offline = await checkOffline(req);

    if (offline.error) {
      return res
        .status(offline.error.status)
        .json(offline.error.body);
    }

    if (offline.duplicate) {
      const again = await populateMessage(
        Message.findById(offline.duplicate._id)
      );
      return res.json(maskForViewer(again, member));
    }

    const scan = await scanText(text);

    const created = await Message.create({
      sender: req.user._id,
      group: group._id,
      text: text.trim(),
      messageType: "text",
      replyTo: reply,
      linkScan: scan.links,
      securityStatus: scan.status,
      clientId: offline.clientId,
      offlineDay: offline.offlineDay
    });

    const populated = await populateMessage(
      Message.findById(created._id)
    );

    broadcastToGroup(
      req.app.get("io"),
      group,
      "groupMessage",
      populated
    );

    res.status(201).json(maskForViewer(populated, member));
  } catch (error) {
    res.status(500).json({
      message: "Message sending failed",
      error: error.message
    });
  }
};

// ---------------- EDIT / DELETE / REACT (DM + group) ----------------

exports.editMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const { text } = req.body;

    if (!ok(id)) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (!text || !text.trim()) {
      return res
        .status(400)
        .json({ message: "Message cannot be empty" });
    }

    const message = await Message.findById(id);

    if (!message || message.isDeleted) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (
      message.messageType !== "text" ||
      idOf(message.sender) !== req.user._id.toString()
    ) {
      return res
        .status(403)
        .json({ message: "You can only edit your own messages" });
    }

    const ctx = await accessFor(message, req.user._id);

    if (!ctx) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const scan = await scanText(text);

    message.text = text.trim();
    message.isEdited = true;
    message.linkScan = scan.links;
    message.securityStatus = scan.status;
    await message.save();

    const populated = await populateMessage(
      Message.findById(message._id)
    );

    broadcastUpdate(req.app.get("io"), populated, ctx);

    res.json(
      ctx.member ? maskForViewer(populated, ctx.member) : populated
    );
  } catch (error) {
    res.status(500).json({ message: "Unable to edit message" });
  }
};

// "Delete for everyone" — sender, or a group admin (moderation)
exports.deleteMessage = async (req, res) => {
  try {
    const { id } = req.params;

    if (!ok(id)) {
      return res.status(404).json({ message: "Message not found" });
    }

    const message = await Message.findById(id).select(
      "+attachment.storedName"
    );

    if (!message) {
      return res.status(404).json({ message: "Message not found" });
    }

    const ctx = await accessFor(message, req.user._id);

    if (!ctx) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const mine =
      idOf(message.sender) === req.user._id.toString();

    const moderator =
      ctx.member && ctx.member.role === "admin";

    if (!mine && !moderator) {
      return res.status(403).json({
        message: "You can only delete your own messages"
      });
    }

    if (message.messageType === "system") {
      return res
        .status(400)
        .json({ message: "System messages can't be deleted" });
    }

    const storedFile = message.attachment?.storedName;

    message.isDeleted = true;
    message.text = "";
    message.mediaUrl = "";
    message.reactions = [];
    message.attachment = undefined;
    await message.save();

    // the shared file goes away with the message
    removePrivateFile(storedFile);

    const populated = await populateMessage(
      Message.findById(message._id)
    );

    broadcastUpdate(req.app.get("io"), populated, ctx);

    res.json(
      ctx.member ? maskForViewer(populated, ctx.member) : populated
    );
  } catch (error) {
    res.status(500).json({ message: "Unable to delete message" });
  }
};

const ALLOWED_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉"];

// One reaction per person; tapping the same one again removes it
exports.reactToMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const { emoji } = req.body;

    if (!ok(id)) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (!ALLOWED_REACTIONS.includes(emoji)) {
      return res.status(400).json({ message: "Unsupported reaction" });
    }

    const message = await Message.findById(id);

    if (
      !message ||
      message.isDeleted ||
      message.messageType === "system"
    ) {
      return res.status(404).json({ message: "Message not found" });
    }

    const ctx = await accessFor(message, req.user._id);

    if (!ctx) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const me = req.user._id.toString();
    const current = message.reactions.find(
      (r) => idOf(r.user) === me
    );

    message.reactions = message.reactions.filter(
      (r) => idOf(r.user) !== me
    );

    if (!current || current.emoji !== emoji) {
      message.reactions.push({ user: req.user._id, emoji });
    }

    await message.save();

    const populated = await populateMessage(
      Message.findById(message._id)
    );

    broadcastUpdate(req.app.get("io"), populated, ctx);

    res.json(
      ctx.member ? maskForViewer(populated, ctx.member) : populated
    );
  } catch (error) {
    res.status(500).json({ message: "Unable to react" });
  }
};

// used by the file-sharing controller
exports.accessFor = accessFor;
exports.validReply = validReply;
