// Helpers for sharing files in chats.

export const MAX_UPLOAD_MB = Number(import.meta.env.VITE_MAX_UPLOAD_MB) || 25;

// keep in step with backend/services/attachments.js
const KINDS = {
  image: ["jpg", "jpeg", "png", "gif", "webp"],
  video: ["mp4", "webm", "mov"],
  audio: ["mp3", "wav", "ogg", "m4a", "aac"],
  file: [
    "pdf", "txt", "md", "csv", "rtf", "json",
    "doc", "docx", "xls", "xlsx", "ppt", "pptx",
    "odt", "ods", "odp",
    "zip", "rar", "7z", "gz", "tar",
  ],
};

export const extOf = (name = "") =>
  (name.split(".").pop() || "").toLowerCase();

export const kindOf = (name) => {
  const ext = extOf(name);
  return (
    Object.keys(KINDS).find((kind) => KINDS[kind].includes(ext)) || null
  );
};

export const ACCEPT = {
  image: "image/jpeg,image/png,image/gif,image/webp",
  video: "video/mp4,video/webm,video/quicktime",
  audio: "audio/*",
  file: KINDS.file.map((e) => `.${e}`).join(","),
};

export const formatSize = (bytes = 0) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
};

const ICONS = {
  pdf: "📕",
  doc: "📘", docx: "📘", odt: "📘", rtf: "📘", txt: "📄", md: "📄",
  xls: "📗", xlsx: "📗", ods: "📗", csv: "📗",
  ppt: "📙", pptx: "📙", odp: "📙",
  zip: "🗜️", rar: "🗜️", "7z": "🗜️", gz: "🗜️", tar: "🗜️",
  json: "🧾",
};

export const iconFor = (name, kind) =>
  kind === "video"
    ? "🎬"
    : kind === "audio"
    ? "🎵"
    : kind === "image"
    ? "🖼️"
    : ICONS[extOf(name)] || "📎";

// why a file can't be sent (or "" when it is fine)
export const checkFile = (file) => {
  if (!kindOf(file.name)) {
    return "This file type isn't allowed";
  }
  if (file.size === 0) return "The file is empty";
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return `Too large (max ${MAX_UPLOAD_MB} MB)`;
  }
  return "";
};

/**
 * Tiny JPEG (about 1 KB) made from the picture. Receivers see only this,
 * blurred, until they download the real image - so the blur is real,
 * not just a style that could be removed in the browser's tools.
 */
export const makePreview = (file) =>
  new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const scale = 28 / Math.max(img.naturalWidth, img.naturalHeight);
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);

        resolve(canvas.toDataURL("image/jpeg", 0.5));
      } catch {
        resolve("");
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve("");
    };

    img.src = url;
  });
