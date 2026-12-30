// Same link rules as backend/services/linkScanner.js, so the URLs found here
// match the ones the server scanned.
const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+)/gi;
const TRAILING = /[),.;:!?'"\]}]+$/;

export const hrefOf = (url) =>
  /^https?:\/\//i.test(url) ? url : `https://${url}`;

export const hasLink = (text = "") => {
  URL_RE.lastIndex = 0;
  return URL_RE.test(text);
};

/** Splits text into [{ type: "text" | "link", value }] parts. */
export const splitLinks = (text = "") => {
  const parts = [];
  let last = 0;
  let match;

  URL_RE.lastIndex = 0;

  while ((match = URL_RE.exec(text))) {
    const raw = match[1];
    const url = raw.replace(TRAILING, "");
    const start = match.index;

    if (start > last) {
      parts.push({ type: "text", value: text.slice(last, start) });
    }

    parts.push({ type: "link", value: url });

    const tail = raw.slice(url.length);
    if (tail) parts.push({ type: "text", value: tail });

    last = start + raw.length;
  }

  if (last < text.length) {
    parts.push({ type: "text", value: text.slice(last) });
  }

  return parts;
};
