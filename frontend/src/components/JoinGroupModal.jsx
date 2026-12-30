import { useState } from "react";

import { errMsg } from "../utils/format";

// accepts a bare code or a full https://.../join/<code> link
const extractCode = (value) =>
  value.trim().split("/").filter(Boolean).pop() || "";

function JoinGroupModal({ onClose, onJoin }) {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();

    const code = extractCode(value);

    if (!code) return;

    setBusy(true);
    setError("");

    try {
      await onJoin(code);
    } catch (err) {
      setError(errMsg(err, "Could not join group"));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal small"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="modal-head">
          <h2>🔗 Join a group</h2>

          <button type="button" onClick={onClose}>
            ✕
          </button>
        </div>

        <p className="modal-hint">
          Paste the invite link (or code) an admin shared with
          you.
        </p>

        <input
          className="modal-input"
          autoFocus
          placeholder="https://…/join/abc123"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />

        {error && <p className="error">{error}</p>}

        <div className="modal-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={onClose}
          >
            Cancel
          </button>

          <button
            type="submit"
            className="btn primary"
            disabled={busy || !value.trim()}
          >
            {busy ? "Joining..." : "Join group"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default JoinGroupModal;
