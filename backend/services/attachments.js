const path = require("path");
const fs = require("fs");

const Message = require("../models/Message");

/**
 * File sharing helpers.
 * Attachments live in backend/private/files - a folder that is NOT served
 * statically. Every download goes through an authenticated, short-lived link
 * (see fileController), so only people inside the chat can reach a file.
 */

const FILES_DIR = path.join(__dirname, "..", "private", "files");
fs.mkdirSync(FILES_DIR, { recursive: true });

const MAX_UPLOAD_MB = Math.max(
  1,
  Math.min(Number(process.env.MAX_UPLOAD_MB) || 25, 200)
);

// extension -> [kind, mime]. Anything not listed here is refused
// (no .exe / .js / .html / .svg ...).
const TYPES = {
  // images
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  png: ["image", "image/png"],
  gif: ["image", "image/gif"],
  webp: ["image", "image/webp"],

  // video
  mp4: ["video", "video/mp4"],
  webm: ["video", "video/webm"],
  mov: ["video", "video/quicktime"],

  // audio
  mp3: ["audio", "audio/mpeg"],
  wav: ["audio", "audio/wav"],
  ogg: ["audio", "audio/ogg"],
  m4a: ["audio", "audio/mp4"],
  aac: ["audio", "audio/aac"],

  // documents
  pdf: ["file", "application/pdf"],
  txt: ["file", "text/plain"],
  md: ["file", "text/markdown"],
  csv: ["file", "text/csv"],
  rtf: ["file", "application/rtf"],
  json: ["file", "application/json"],
  doc: ["file", "application/msword"],
  docx: [
    "file",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ],
  xls: ["file", "application/vnd.ms-excel"],
  xlsx: [
    "file",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ],
  ppt: ["file", "application/vnd.ms-powerpoint"],
  pptx: [
    "file",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ],
  odt: ["file", "application/vnd.oasis.opendocument.text"],
  ods: ["file", "application/vnd.oasis.opendocument.spreadsheet"],
  odp: ["file", "application/vnd.oasis.opendocument.presentation"],

  // archives
  zip: ["file", "application/zip"],
  rar: ["file", "application/vnd.rar"],
  "7z": ["file", "application/x-7z-compressed"],
  gz: ["file", "application/gzip"],
  tar: ["file", "application/x-tar"]
};

const extOf = (name) =>
  path.extname(String(name || "")).slice(1).toLowerCase();

// -> { ext, kind, mime } or null when the type is not allowed
const classify = (name) => {
  const ext = extOf(name);
  const entry = TYPES[ext];
  return entry ? { ext, kind: entry[0], mime: entry[1] } : null;
};

// the name people see: no folders, no control characters, not too long
const safeName = (name) => {
  const base = path
    .basename(String(name || "file").replace(/\\/g, "/"))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "")
    .trim();

  if (!base) return "file";

  if (base.length <= 120) return base;

  const ext = path.extname(base);
  return base.slice(0, 120 - ext.length) + ext;
};

// really an image? (the extension alone can be faked)
const sniffImage = (filePath) => {
  try {
    const fd = fs.openSync(filePath, "r");
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);

    const hex = head.toString("hex");

    return (
      hex.startsWith("ffd8ff") || // jpeg
      hex.startsWith("89504e470d0a1a0a") || // png
      head.toString("ascii", 0, 4) === "GIF8" ||
      (head.toString("ascii", 0, 4) === "RIFF" &&
        head.toString("ascii", 8, 12) === "WEBP")
    );
  } catch {
    return false;
  }
};

const STORED_RE = /^file-[\w-]+\.[a-z0-9]{1,5}$/;

const pathFor = (storedName) =>
  path.join(FILES_DIR, path.basename(String(storedName || "")));

const removePrivateFile = (storedName) => {
  if (!STORED_RE.test(path.basename(String(storedName || "")))) return;
  fs.unlink(pathFor(storedName), () => {});
};

// when messages are deleted in bulk (group deleted), delete their files too
const purgeFiles = async (filter) => {
  try {
    const rows = await Message.find({
      ...filter,
      "attachment.originalName": { $exists: true }
    }).select("+attachment.storedName");

    rows.forEach((m) => removePrivateFile(m.attachment?.storedName));
  } catch (error) {
    console.error("File cleanup failed:", error.message);
  }
};

// builds a safe Content-Disposition header
const dispositionFor = (name, inline) => {
  const ascii =
    String(name)
      // eslint-disable-next-line no-control-regex
      .replace(/[^\x20-\x7e]/g, "_")
      .replace(/["\\]/g, "_") || "file";

  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(
    name
  )}`;
};

// tiny blurred thumbnail made by the sender's browser (a few KB)
const PREVIEW_RE =
  /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

const cleanPreview = (value) =>
  typeof value === "string" &&
  value.length <= 9000 &&
  PREVIEW_RE.test(value)
    ? value
    : "";

module.exports = {
  FILES_DIR,
  MAX_UPLOAD_MB,
  TYPES,
  STORED_RE,
  classify,
  safeName,
  sniffImage,
  pathFor,
  removePrivateFile,
  purgeFiles,
  dispositionFor,
  cleanPreview
};
