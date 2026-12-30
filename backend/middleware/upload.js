const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");

const UPLOAD_DIR = path.join(__dirname, "..", "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const IMAGE_EXT = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif"
};

const AUDIO_EXT = {
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav"
};

// file name is random and the extension comes from the mime type,
// never from what the client called the file
const makeStorage = (prefix, table) =>
  multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const base = file.mimetype.split(";")[0];
      const ext = table[base] || "";
      cb(
        null,
        `${prefix}-${Date.now()}-${crypto
          .randomBytes(6)
          .toString("hex")}${ext}`
      );
    }
  });

const makeFilter = (table, label) => (req, file, cb) => {
  const base = file.mimetype.split(";")[0];
  if (table[base]) return cb(null, true);
  cb(new Error(`Only ${label} files are allowed`));
};

exports.uploadImage = multer({
  storage: makeStorage("photo", IMAGE_EXT),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: makeFilter(IMAGE_EXT, "image (JPG, PNG, WEBP, GIF)")
});

exports.uploadGroupImage = multer({
  storage: makeStorage("group", IMAGE_EXT),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: makeFilter(IMAGE_EXT, "image (JPG, PNG, WEBP, GIF)")
});

exports.uploadAudio = multer({
  storage: makeStorage("voice", AUDIO_EXT),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: makeFilter(AUDIO_EXT, "audio")
});

exports.UPLOAD_DIR = UPLOAD_DIR;

// delete one of OUR uploads (photo-*, group-*) given its public path
exports.removeUpload = (publicPath) => {
  if (typeof publicPath !== "string") return;
  const name = path.basename(publicPath);
  if (!/^(photo|group)-[\w-]+\.\w+$/.test(name)) return;
  fs.unlink(path.join(UPLOAD_DIR, name), () => {});
};

// turns multer errors into normal JSON responses
exports.handleUploadErrors = (err, req, res, next) => {
  if (!err) return next();
  const message =
    err.code === "LIMIT_FILE_SIZE"
      ? "File is too large"
      : err.message || "Upload failed";
  res.status(400).json({ message });
};
