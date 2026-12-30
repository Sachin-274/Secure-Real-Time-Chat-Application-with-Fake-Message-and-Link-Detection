// Where the backend serves uploaded files from (profile photos, voice notes)
export const API_ORIGIN = "http://localhost:5000";

export const mediaUrl = (path) => {
  if (!path) return "";
  if (/^(https?:|blob:|data:)/i.test(path)) return path;
  return `${API_ORIGIN}${path}`;
};

export const formatDuration = (seconds = 0) => {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, "0");
  return `${m}:${s}`;
};

// unique id for a message written on this device (lets the server ignore retries)
export const newId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
