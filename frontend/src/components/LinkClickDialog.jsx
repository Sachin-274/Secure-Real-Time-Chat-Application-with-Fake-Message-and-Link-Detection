import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import api from "../services/api";
import { hrefOf } from "../utils/links";

const VERDICT = {
  checking: {
    icon: "🔎",
    title: "Scanning this link…",
    text: "Checking it for phishing, malware and scams.",
  },
  safe: {
    icon: "✅",
    title: "No threats found",
    text: "Our scan didn't find anything wrong with this link. Still, only open links from people you trust.",
  },
  suspicious: {
    icon: "⚠️",
    title: "This link looks suspicious",
    text: "Be careful. Don't enter passwords, OTPs or card details on it, and don't install anything from it.",
  },
  blocked: {
    icon: "⛔",
    title: "This link looks dangerous",
    text: "It looks like phishing or malware. Opening it could steal your passwords or infect your device.",
  },
  unknown: {
    icon: "ℹ️",
    title: "Couldn't scan this link",
    text: "The scanner isn't reachable right now (are you offline?). Open it only if you trust the sender.",
  },
};

const RANK = { safe: 0, suspicious: 1, blocked: 2 };

// the website name, so people can see where the link really goes
const hostOf = (url) => {
  try {
    return new URL(hrefOf(url)).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/**
 * Pop-up shown when somebody taps a link in a message.
 * The link is scanned again right now (reputation changes) and the answer is
 * combined with what was found when the message arrived.
 */
function LinkClickDialog({ url, stored = null, senderName = "", onClose }) {
  const [live, setLive] = useState(null); // { status, reasons } | "failed"
  const [understood, setUnderstood] = useState(false);
  const [copied, setCopied] = useState(false);

  const openButton = useRef(null);

  useEffect(() => {
    let cancelled = false;

    api
      .post("/security/scan", { text: url })
      .then((response) => {
        if (cancelled) return;

        const hit = response.data.links?.find((l) => l.url === url);

        setLive(
          hit
            ? { status: hit.status, reasons: hit.reasons || [] }
            : { status: response.data.status || "safe", reasons: [] }
        );
      })
      .catch(() => !cancelled && setLive("failed"));

    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // combine the stored result with the fresh one - the worse of the two wins
  const known = [stored, live && live !== "failed" ? live : null].filter(
    Boolean
  );

  let status;
  let reasons = [];

  if (known.length) {
    const worst = known.reduce((a, b) =>
      RANK[b.status] > RANK[a.status] ? b : a
    );

    status = worst.status;
    reasons = [...new Set(known.flatMap((k) => k.reasons || []))];
  } else {
    status = live === "failed" ? "unknown" : "checking";
  }

  // a stored warning is shown immediately; the fresh scan can only add to it
  const scanning = live === null;
  const verdict = VERDICT[status];

  const risky = status === "blocked";
  const canOpen = status !== "checking" && (!risky || understood);

  const open = () => {
    window.open(hrefOf(url), "_blank", "noopener,noreferrer");
    onClose();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hrefOf(url));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard not available */
    }
  };

  const tone =
    status === "blocked"
      ? "blocked"
      : status === "suspicious"
      ? "suspicious"
      : status === "safe"
      ? "safe"
      : "neutral";

  return createPortal(
    <div
      className="risk-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label={verdict.title}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`risk-dialog link-click ${tone}`}>
        <div className="risk-icon">{verdict.icon}</div>

        <h3>{verdict.title}</h3>

        {senderName && (
          <p className="risk-where">link sent by {senderName}</p>
        )}

        <div className="lc-site">
          <small>You are about to open</small>
          <strong>{hostOf(url)}</strong>
          <code>{url}</code>
        </div>

        <p className="risk-advice">{verdict.text}</p>

        {scanning && status !== "checking" && (
          <p className="lc-recheck">
            <span className="lc-spin" /> Re-checking…
          </p>
        )}

        {reasons.length > 0 && (
          <ul className="lc-reasons">
            {reasons.slice(0, 5).map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ul>
        )}

        {risky && (
          <label className="lc-understand">
            <input
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
            />
            I understand the risk and still want to open it
          </label>
        )}

        <div className="risk-actions lc-actions">
          <button
            ref={openButton}
            type="button"
            className="btn primary"
            onClick={onClose}
            autoFocus
          >
            Cancel
          </button>

          <button type="button" className="btn ghost" onClick={copy}>
            {copied ? "Copied ✓" : "Copy link"}
          </button>

          <button
            type="button"
            className={`btn ${
              status === "safe" ? "open-safe" : "danger-outline"
            }`}
            disabled={!canOpen}
            onClick={open}
          >
            {status === "safe"
              ? "Open link"
              : status === "checking"
              ? "Checking…"
              : "Open anyway"}
          </button>
        </div>
      </div>
    </div>,
    document.fullscreenElement || document.body
  );
}

export default LinkClickDialog;
