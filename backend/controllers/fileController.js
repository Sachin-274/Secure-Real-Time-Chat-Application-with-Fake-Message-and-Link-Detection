const fs = require("fs");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

const Message = require("../models/Message");
const Group = require("../models/Group");

const { isOnline } = require("../socket/presence");
const { scanText } = require("../services/linkScanner");
const {
  findMember,
  maskForViewer
} = require("../services/historyAccess");
const {
  idOf,
  populateMessage,
  emitToUsers,
  broadcastToGroup
} = require("../services/realtime");
const {
  classify,
  safeName,
  sniffImage,
  pathFor,
  removePrivateFile,
  dispositionFor,
  cleanPreview
} = require("../services/attachments");

const { accessFor, validReply } = require("./messageController");

const ok = (id) => mongoose.isValidObjectId(id);

const discard = (file) => file && fs.unlink(file.path, () => {});

const LINK_TTL = "2m";

// ---------------------------------------------------------------
// POST /api/messages/file
//   multipart: file, caption?, preview?, replyTo?, receiver | groupId
// ---------------------------------------------------------------
exports.sendAttachment = async (req, res) => {
  const file = req.file;

  try {
    if (!file) {
      return res.status(400).json({ message: "No file received" });
    }

    const { receiver, groupId } = req.body;
    const info = classify(file.originalname);

    if (!info) {
      discard(file);
      return res.status(400).json({ message: "File type not allowed" });
    }

    // pictures must really be pictures
    if (info.kind === "image" && !sniffImage(file.path)) {
      discard(file);
      return res.status(400).json({
        message: "That file isn't a valid image"
      });
    }

    const caption = String(req.body.caption || "")
      .trim()
      .slice(0, 1000);

    const scan = caption
      ? await scanText(caption)
      : { links: [], status: "safe" };

    const attachment = {
      originalName: safeName(file.originalname),
      size: file.size,
      mime: info.mime,
      kind: info.kind,
      preview:
        info.kind === "image" ? cleanPreview(req.body.preview) : "",
      downloadedBy: [],
      storedName: file.filename
    };

    const base = {
      sender: req.user._id,
      messageType: info.kind === "image" ? "image" : "file",
      text: caption,
      attachment,
      linkScan: scan.links,
      securityStatus: scan.status
    };

    const io = req.app.get("io");

    // ----- group -----
    if (groupId) {
      if (!ok(groupId)) {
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

      const reply = await validReply(req.body.replyTo, {
        group: group._id,
        createdAt: { $gte: member.historyFrom }
      });

      if (reply === false) {
        discard(file);
        return res
          .status(400)
          .json({ message: "Invalid message to reply to" });
      }

      const created = await Message.create({
        ...base,
        group: group._id,
        replyTo: reply
      });

      const populated = await populateMessage(
        Message.findById(created._id)
      );

      broadcastToGroup(io, group, "groupMessage", populated);

      return res.status(201).json(maskForViewer(populated, member));
    }

    // ----- direct message -----
    if (!receiver || !ok(receiver)) {
      discard(file);
      return res.status(400).json({ message: "Receiver is required" });
    }

    const reply = await validReply(req.body.replyTo, {
      group: null,
      $or: [
        { sender: req.user._id, receiver },
        { sender: receiver, receiver: req.user._id }
      ]
    });

    if (reply === false) {
      discard(file);
      return res
        .status(400)
        .json({ message: "Invalid message to reply to" });
    }

    const created = await Message.create({
      ...base,
      receiver,
      replyTo: reply,
      isDelivered: isOnline(receiver)
    });

    const populated = await populateMessage(
      Message.findById(created._id)
    );

    emitToUsers(io, [receiver, req.user._id], "newMessage", populated);

    res.status(201).json(populated);
  } catch (error) {
    discard(file);
    console.error("Send file:", error.message);
    res.status(500).json({ message: "File could not be sent" });
  }
};

// ---------------------------------------------------------------
// POST /api/messages/:id/file/access   { mode: "view" | "download" }
// Hands out a link that works for two minutes.
//   view      pictures (only after download), video, audio
//   download  everything; for a picture it also un-blurs it for you
// ---------------------------------------------------------------
exports.fileAccess = async (req, res) => {
  try {
    const { id } = req.params;
    const mode = req.body.mode === "view" ? "view" : "download";

    if (!ok(id)) {
      return res.status(404).json({ message: "File not found" });
    }

    const message = await Message.findById(id).select(
      "+attachment.storedName"
    );

    const att = message?.attachment;

    if (!message || message.isDeleted || !att?.storedName) {
      return res.status(404).json({ message: "File not found" });
    }

    const ctx = await accessFor(message, req.user._id);

    if (!ctx) {
      return res.status(403).json({ message: "Not allowed" });
    }

    const me = req.user._id.toString();
    const mine = idOf(message.sender) === me;
    const downloaded = (att.downloadedBy || []).some(
      (u) => String(u) === me
    );

    if (mode === "view") {
      if (att.kind === "file") {
        return res
          .status(400)
          .json({ message: "No preview for this file type" });
      }

      if (att.kind === "image" && !mine && !downloaded) {
        return res.status(403).json({
          message: "Download the picture to see it clearly"
        });
      }
    }

    // first download of a picture: it becomes clear for this person
    if (mode === "download" && !mine && !downloaded) {
      await Message.updateOne(
        { _id: message._id },
        { $addToSet: { "attachment.downloadedBy": req.user._id } }
      );

      const populated = await populateMessage(
        Message.findById(message._id)
      );

      const io = req.app.get("io");

      if (ctx.group) {
        // each person only learns about their own download
        [me, idOf(message.sender)].forEach((userId) => {
          const member = findMember(ctx.group, userId);
          if (member) {
            io.to(userId).emit(
              "messageUpdated",
              maskForViewer(populated, member)
            );
          }
        });
      } else {
        emitToUsers(
          io,
          [message.sender, me],
          "messageUpdated",
          populated
        );
      }
    }

    const token = jwt.sign(
      { m: message._id.toString(), u: me, mode },
      process.env.JWT_SECRET,
      { expiresIn: LINK_TTL, audience: "file" }
    );

    res.json({
      url: `/api/files/${token}`,
      name: att.originalName,
      size: att.size,
      mime: att.mime,
      kind: att.kind
    });
  } catch (error) {
    console.error("File access:", error.message);
    res.status(500).json({ message: "Unable to open the file" });
  }
};

// ---------------------------------------------------------------
// GET /api/files/:token      (no login header: the link itself is the key)
// ---------------------------------------------------------------
exports.serveFile = async (req, res) => {
  try {
    let payload;

    try {
      payload = jwt.verify(req.params.token, process.env.JWT_SECRET, {
        audience: "file"
      });
    } catch {
      return res
        .status(401)
        .send("This link has expired - open the file again from the chat.");
    }

    const message = await Message.findById(payload.m).select(
      "+attachment.storedName"
    );

    const att = message?.attachment;

    if (!message || message.isDeleted || !att?.storedName) {
      return res.status(404).send("File not found");
    }

    const absolute = pathFor(att.storedName);

    if (!fs.existsSync(absolute)) {
      return res.status(404).send("File no longer available");
    }

    // only pictures / audio / video are ever shown inside the page
    const inline =
      payload.mode === "view" &&
      ["image", "video", "audio"].includes(att.kind);

    res.sendFile(absolute, {
      headers: {
        "Content-Type": att.mime,
        "Content-Disposition": dispositionFor(att.originalName, inline),
        "Cache-Control": "private, max-age=120",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cross-Origin-Resource-Policy": "cross-origin"
      }
    });
  } catch (error) {
    console.error("Serve file:", error.message);
    if (!res.headersSent) res.status(500).send("Unable to open the file");
  }
};

exports.removePrivateFile = removePrivateFile;
