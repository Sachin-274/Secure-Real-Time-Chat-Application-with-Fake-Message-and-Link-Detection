const User = require("../models/User");

exports.getUsers = async (
  req,
  res
) => {

  try {

    const users =
      await User.find({
        _id: {
          $ne: req.user._id
        }
      })
        .select("-password -phone -birthdayWishYear")
        .sort({
          name: 1
        });

    res.json(users);

  } catch (error) {

    res.status(500).json({
      message:
        "Unable to load users"
    });

  }

};

exports.getUser = async (
  req,
  res
) => {

  try {

    const user =
      await User.findById(
        req.params.id
      ).select("-password -phone -birthdayWishYear");

    if (!user) {

      return res.status(404).json({
        message:
          "User not found"
      });

    }

    res.json(user);

  } catch (error) {

    res.status(500).json({
      message:
        "Unable to load user"
    });

  }

};

// ---------------- Module 2: my profile ----------------

const fs = require("fs");
const path = require("path");
const { UPLOAD_DIR } = require("../middleware/upload");
const { normalizePhone } = require("../utils/phone");

const shapeMe = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  profileImage: user.profileImage,
  about: user.about,
  phone: user.phone,
  birthday: user.birthday
    ? user.birthday.toISOString().slice(0, 10)
    : ""
});

const publicShape = (user) => ({
  userId: user._id,
  name: user.name,
  profileImage: user.profileImage,
  about: user.about,
  birthday: user.birthday
});

// delete the previous photo file (only our own uploads)
const removeOldPhoto = (imagePath) => {
  if (!imagePath || !imagePath.startsWith("/uploads/photo-")) return;
  const file = path.join(UPLOAD_DIR, path.basename(imagePath));
  fs.unlink(file, () => {});
};

exports.getMe = async (req, res) => {
  res.json(shapeMe(req.user));
};

exports.updateProfile = async (req, res) => {
  try {
    const { name, about, phone, birthday } = req.body;
    const user = await User.findById(req.user._id);

    if (name !== undefined) {
      const clean = String(name).trim();
      if (clean.length < 2 || clean.length > 40) {
        return res.status(400).json({
          message: "Name must be 2-40 characters"
        });
      }
      user.name = clean;
    }

    if (about !== undefined) {
      user.about = String(about).trim().slice(0, 200);
    }

    if (phone !== undefined) {
      const clean = normalizePhone(phone);

      if (clean === null) {
        return res.status(400).json({
          message: "Enter a valid phone number (7-15 digits)"
        });
      }

      if (
        clean &&
        (await User.exists({ phone: clean, _id: { $ne: user._id } }))
      ) {
        return res.status(400).json({
          message: "This phone number is already used by another account"
        });
      }

      user.phone = clean;
    }

    if (birthday !== undefined) {
      if (!birthday) {
        user.birthday = null;
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)) {
          return res.status(400).json({
            message: "Birthday must look like YYYY-MM-DD"
          });
        }
        const date = new Date(`${birthday}T00:00:00.000Z`);
        if (
          Number.isNaN(date.getTime()) ||
          date > new Date() ||
          date.getUTCFullYear() < 1900
        ) {
          return res
            .status(400)
            .json({ message: "Enter a valid birthday" });
        }
        user.birthday = date;
      }
    }

    await user.save();

    req.app.get("io").emit("profileUpdated", publicShape(user));

    res.json(shapeMe(user));
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        message: "This phone number is already used by another account"
      });
    }
    res.status(500).json({ message: "Unable to update profile" });
  }
};

exports.uploadPhoto = async (req, res) => {
  try {
    if (!req.file) {
      return res
        .status(400)
        .json({ message: "Please choose an image" });
    }

    const user = await User.findById(req.user._id);

    removeOldPhoto(user.profileImage);

    user.profileImage = `/uploads/${req.file.filename}`;
    await user.save();

    req.app.get("io").emit("profileUpdated", publicShape(user));

    res.json(shapeMe(user));
  } catch (error) {
    res.status(500).json({ message: "Unable to save photo" });
  }
};

exports.removePhoto = async (req, res) => {
  try {
    const user = await User.findById(req.user._id);

    removeOldPhoto(user.profileImage);

    user.profileImage = "";
    await user.save();

    req.app.get("io").emit("profileUpdated", publicShape(user));

    res.json(shapeMe(user));
  } catch (error) {
    res.status(500).json({ message: "Unable to remove photo" });
  }
};
