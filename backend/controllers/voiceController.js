const fs = require("fs");
const mongoose = require("mongoose");

const Message = require("../models/Message");
const Group = require("../models/Group");

const { isOnline } = require("../socket/presence");
const { findMember } = require("../services/historyAccess");
const {
  populateMessage,
  emitToUsers,
  broadcastToGroup
} = require("../services/realtime");
const { maskForViewer } = require("../services/historyAccess");

const discard = (file) => file && fs.unlink(file.path, () => {});

// POST /api/messages/voice   multipart: audio, duration, receiver | groupId
exports.sendVoice = async (req, res) => {
  const file = req.file;

  try {
    if (!file) {
      return res
        .status(400)
        .json({ message: "No recording received" });
    }

    const { receiver, groupId } = req.body;
    const duration = Math.max(
      0,
      Math.min(Number(req.body.duration) || 0, 60 * 30)
    );

    const io = req.app.get("io");

    // ----- group voice note -----
    if (groupId) {
      if (!mongoose.isValidObjectId(groupId)) {
        discard(file);
        return res.status(404).json({ message: "Group not found" });
      }

      const group = await Group.findById(groupId);
      const member = group && findMember(group, req.user._id);

      if (!member) {
        discard(file);
        return res
          .status(403)
          .json({ message: "You are not in this group" });
      }

      if (group.onlyAdminsCanPost && member.role !== "admin") {
        discard(file);
        return res.status(403).json({
          message: "Only admins can post in this group"
        });
      }

      const created = await Message.create({
        sender: req.user._id,
        group: group._id,
        messageType: "voice",
        mediaUrl: `/uploads/${file.filename}`,
        duration
      });

      const populated = await populateMessage(
        Message.findById(created._id)
      );

      broadcastToGroup(io, group, "groupMessage", populated);

      return res
        .status(201)
        .json(maskForViewer(populated, member));
    }

    // ----- direct voice note -----
    if (!receiver || !mongoose.isValidObjectId(receiver)) {
      discard(file);
      return res
        .status(400)
        .json({ message: "Receiver is required" });
    }

    const created = await Message.create({
      sender: req.user._id,
      receiver,
      messageType: "voice",
      mediaUrl: `/uploads/${file.filename}`,
      duration,
      isDelivered: isOnline(receiver)
    });

    const populated = await populateMessage(
      Message.findById(created._id)
    );

    emitToUsers(io, [receiver, req.user._id], "newMessage", populated);

    res.status(201).json(populated);
  } catch (error) {
    discard(file);
    res.status(500).json({ message: "Voice message failed" });
  }
};
