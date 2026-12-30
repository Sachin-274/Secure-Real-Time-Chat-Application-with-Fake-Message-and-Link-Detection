const express = require("express");

const g = require("../controllers/groupController");

const protect = require("../middleware/authMiddleware");
const {
  uploadGroupImage,
  handleUploadErrors
} = require("../middleware/upload");

const router = express.Router();

router.use(protect);

router.get("/", g.getMyGroups);
router.post("/", g.createGroup);

// invite links (must come before "/:id")
router.post("/join/:code", g.joinByInvite);

router.get("/:id", g.getGroup);
router.put("/:id", g.updateGroup);
router.delete("/:id", g.deleteGroup);
router.put("/:id/read", g.markRead);
router.post("/:id/invite/regenerate", g.regenerateInvite);

// group photo (admins only)
router.post(
  "/:id/photo",
  g.adminGate,
  uploadGroupImage.single("photo"),
  g.uploadPhoto
);
router.delete("/:id/photo", g.adminGate, g.removePhoto);

// members
router.post("/:id/members", g.addMembers);
router.put("/:id/members/:userId/role", g.setRole);
router.delete("/:id/members/:userId", g.removeMember);

// history access
router.get(
  "/:id/members/:userId/history-preview",
  g.previewMemberHistory
);
router.put(
  "/:id/members/:userId/history",
  g.grantMemberHistory
);
router.post("/:id/history-request", g.requestHistory);

router.use(handleUploadErrors);

module.exports = router;
