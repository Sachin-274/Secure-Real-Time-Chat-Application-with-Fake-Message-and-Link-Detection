const express = require("express");

const {
  getUsers,
  getUser,
  getMe,
  updateProfile,
  uploadPhoto,
  removePhoto
} = require("../controllers/userController");

const protect = require("../middleware/authMiddleware");
const {
  uploadImage,
  handleUploadErrors
} = require("../middleware/upload");

const router = express.Router();

router.get("/", protect, getUsers);

// my profile (must come before "/:id")
router.get("/me", protect, getMe);
router.put("/me", protect, updateProfile);
router.post(
  "/me/photo",
  protect,
  uploadImage.single("photo"),
  uploadPhoto
);
router.delete("/me/photo", protect, removePhoto);

router.get("/:id", protect, getUser);

router.use(handleUploadErrors);

module.exports = router;
