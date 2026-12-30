const express = require("express");

const {
  createConversation,
  getMessages,
  sendMessage,
  markAsRead,
  markConversationRead,
  getGroupMessages,
  sendGroupMessage,
  editMessage,
  deleteMessage,
  reactToMessage
} = require("../controllers/messageController");

const { sendVoice } = require("../controllers/voiceController");
const {
  sendAttachment,
  fileAccess
} = require("../controllers/fileController");

const protect = require("../middleware/authMiddleware");
const {
  uploadAudio,
  handleUploadErrors
} = require("../middleware/upload");
const {
  uploadAttachment
} = require("../middleware/attachmentUpload");

const router = express.Router();

router.use(protect);

router.post("/conversation", createConversation);

// voice notes (multipart upload)
router.post("/voice", uploadAudio.single("audio"), sendVoice);

// files and pictures (multipart upload) + signed access links
router.post("/file", uploadAttachment.single("file"), sendAttachment);
router.post("/:id/file/access", fileAccess);

// group chat
router.get("/group/:groupId", getGroupMessages);
router.post("/group/:groupId", sendGroupMessage);

// read receipts
router.put("/read-all/:userId", markConversationRead);
router.put("/read/:id", markAsRead);

// message actions (DM + group)
router.put("/edit/:id", editMessage);
router.post("/react/:id", reactToMessage);
router.delete("/:id", deleteMessage);

// direct chat
router.get("/:userId", getMessages);
router.post("/", sendMessage);

router.use(handleUploadErrors);

module.exports = router;
