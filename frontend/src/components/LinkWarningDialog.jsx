import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

const COPY = {
  blocked: {
    icon: "⛔",
    send: "This message contains a dangerous link",
    receive: (name) => `${name} sent you a dangerous link`,
    advice:
      "It looks like phishing or malware. Opening it could steal your passwords or infect your device.",
  },
  suspicious: {
    icon: "⚠️",
    send: "This message contains a suspicious link",
    receive: (name) => `${name} sent you a suspicious link`,
    advice:
      "Be careful. Don't enter passwords, OTPs or card details on it, and don't install anything from it.",
  },
};

/**
 * Module 5 - the popup shown when a link looks risky.
 *
 *   mode="send"     before sending: "Send anyway" / "Edit message"
 *   mode="receive"  a message just arrived: "I understand"
 *
 * It is drawn inside the full-screen element when there is one (a call or a
 * full-screen chat), otherwise a popup would be hidden behind it.
 */
function LinkWarningDialog({
  mode = "receive",
  status = "suspicious",
  links = [],
  senderName = "Someone",
  where = "",
  preview = "",
  more = 0,
  onConfirm,
  onCancel,
}) {
  const copy = COPY[status] || COPY.suspicious;
  const sending = mode === "send";

  const safeButton = useRef(null);

  useEffect(() => {
    safeButton.current?.focus();

    const onKey = (event) => {
      if (event.key === "Escape") onCancel?.();
    };

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const title = sending
    ? copy.send
    : copy.receive(senderName);

  return createPortal(
    <div
      className="risk-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        // a portal still bubbles to its React parent (e.g. a modal that
        // closes on outside click) - keep clicks inside the popup
        e.stopPropagation();

        if (e.target === e.currentTarget && !sending) onCancel?.();
      }}
    >
      <div className={`risk-dialog ${status}`}>
        <div className="risk-icon">{copy.icon}</div>

        <h3>{title}</h3>

        {!sending && where && (
          <p className="risk-where">in {where}</p>
        )}

        <p className="risk-advice">{copy.advice}</p>

        {preview && (
          <blockquote className="risk-preview">{preview}</blockquote>
        )}

        <div className="risk-links">
          {links.map((link) => (
            <div key={link.url} className="risk-link">
              <code>{link.url}</code>

              <ul>
                {(link.reasons || []).slice(0, 4).map((reason, i) => (
                  <li key={i}>{reason}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {more > 0 && (
          <p className="risk-more">
            +{more} more warning{more === 1 ? "" : "s"} waiting
          </p>
        )}

        <div className="risk-actions">
          {sending ? (
            <>
              <button
                ref={safeButton}
                type="button"
                className="btn primary"
                onClick={onCancel}
              >
                Edit message
              </button>

              <button
                type="button"
                className="btn danger-outline"
                onClick={onConfirm}
              >
                Send anyway
              </button>
            </>
          ) : (
            <button
              ref={safeButton}
              type="button"
              className="btn primary"
              onClick={onCancel}
            >
              I understand - don't open it
            </button>
          )}
        </div>
      </div>
    </div>,
    document.fullscreenElement || document.body
  );
}

export default LinkWarningDialog;
