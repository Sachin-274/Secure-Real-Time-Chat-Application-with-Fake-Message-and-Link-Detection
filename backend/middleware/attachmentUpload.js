const crypto = require("crypto");
const multer = require("multer");

const {
  FILES_DIR,
  MAX_UPLOAD_MB,
  classify
} = require("../services/attachments");

// random file name on disk; the extension comes from our allow-list
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, FILES_DIR),
  filename: (req, file, cb) => {
    const info = classify(file.originalname);

    cb(
      null,
      `file-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${
        info ? info.ext : "bin"
      }`
    );
  }
});

exports.uploadAttachment = multer({
  storage,
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (classify(file.originalname)) return cb(null, true);

    cb(
      new Error(
        "This file type isn't allowed. Send documents, images, audio, video or zip files."
      )
    );
  }
});
