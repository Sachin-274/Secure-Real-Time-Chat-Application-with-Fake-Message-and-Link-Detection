import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import {
  NEVER_SHARE,
  TYPES,
  highlightParts,
  kindsOf,
} from "../utils/sensitive";

/**
 * Pop-up shown BEFORE a message with private details is sent
 * (bank details, card numbers, ATM / UPI PIN, OTP, passwords...).
 *
 *   Edit message  - go back and change it (the safe choice, focused)
 *   Send masked   - sends it with the secret digits replaced by dots
 *   Send anyway   - sends it exactly as typed
 */
function SensitiveWarningDialog({ text, found, onEdit, onMasked, onSend }) {
  const editButton = useRef(null);

  const kinds = kindsOf(found);
  const severe = kinds.some((k) => NEVER_SHARE.has(k));

  useEffect(() => {
    editButton.current?.focus();

    const onKey = (event) => {
      if (event.key === "Escape") onEdit();
    };

    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onEdit]);

  return createPortal(
    <div
      className="risk-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-label="Send private information?"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div className={`risk-dialog sensitive ${severe ? "blocked" : "suspicious"}`}>
        <div className="risk-icon">🔐</div>

        <h3>Send private information?</h3>

        <p className="risk-advice">
          Your message looks like it contains details that should stay
          private:
        </p>

        <ul className="sens-kinds">
          {kinds.map((kind) => (
            <li key={kind}>
              <span>{TYPES[kind].icon}</span>
              {TYPES[kind].label}
            </li>
          ))}
        </ul>

        <blockquote className="risk-preview sens-preview">
          {highlightParts(text, found).map((part, i) =>
            part.secret ? (
              <mark key={i}>{part.value}</mark>
            ) : (
              <span key={i}>{part.value}</span>
            )
          )}
        </blockquote>

        <p className="sens-tip">
          {severe
            ? "Banks, the police and support teams never ask for your PIN, OTP, CVV or password. Anyone who sees this chat - or gets into your account - could use them to take your money."
            : "Anyone who sees this chat, or gets into either account, could misuse these details. Share them only when you truly have to, and only with someone you trust."}
        </p>

        <div className="risk-actions sens-actions">
          <button
            ref={editButton}
            type="button"
            className="btn primary"
            onClick={onEdit}
          >
            Edit message
          </button>

          <button type="button" className="btn ghost" onClick={onMasked}>
            🙈 Send masked
          </button>

          <button
            type="button"
            className="btn danger-outline"
            onClick={onSend}
          >
            Send anyway
          </button>
        </div>
      </div>
    </div>,
    document.fullscreenElement || document.body
  );
}

export default SensitiveWarningDialog;
