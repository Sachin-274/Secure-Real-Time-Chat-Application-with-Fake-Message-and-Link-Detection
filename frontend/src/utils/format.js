export const errMsg = (
  error,
  fallback = "Something went wrong"
) => {
  if (error?.response?.data?.message) {
    return error.response.data.message;
  }

  // the request never reached the server
  if (error && error.request && !error.response) {
    return "No internet connection";
  }

  return fallback;
};

export const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

export const dayLabel = (value) => {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);

  if (sameDay(date, today)) return "Today";
  if (sameDay(date, yesterday)) return "Yesterday";

  return date.toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "short",
    year:
      date.getFullYear() !== today.getFullYear()
        ? "numeric"
        : undefined,
  });
};

export const clockTime = (value) =>
  new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

// time today, short date otherwise (for sidebar previews)
export const shortTime = (value) => {
  const date = new Date(value);
  return sameDay(date, new Date())
    ? clockTime(date)
    : date.toLocaleDateString([], {
        day: "numeric",
        month: "short",
      });
};

export const shortDate = (value) =>
  new Date(value).toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const PALETTE = [
  "#6366f1",
  "#ec4899",
  "#f59e0b",
  "#10b981",
  "#0ea5e9",
  "#8b5cf6",
  "#ef4444",
  "#14b8a6",
];

// stable colour per person, used for sender names in groups
export const nameColor = (name = "") => {
  let hash = 0;
  for (const char of name) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return PALETTE[hash % PALETTE.length];
};

// human description of one member's history window (admin view)
export const historyLabel = (member) => {
  const access = member.historyAccess || {};

  if (access.mode === "all") return "Full history";
  if (access.mode === "since") {
    return `Since ${shortDate(member.historyFrom)}`;
  }
  return "New messages only";
};

export const GROUP_EMOJIS = [
  "👥", "🚀", "🎮", "📚", "🎵", "⚽",
  "🍕", "✈️", "💼", "🎨", "🏡", "🔥",
];

export const GROUP_COLORS = [
  "#6366f1", "#ec4899", "#f59e0b",
  "#10b981", "#0ea5e9", "#ef4444",
];
