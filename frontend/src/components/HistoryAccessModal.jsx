import { useEffect, useState } from "react";

import api from "../services/api";

import {
  errMsg,
  historyLabel,
  shortDate,
} from "../utils/format";

const OPTIONS = [
  {
    mode: "none",
    icon: "🚫",
    title: "Don't share",
    text: "Only messages sent after they joined",
  },
  {
    mode: "all",
    icon: "📚",
    title: "Full history",
    text: "Everything ever sent in this group",
  },
  {
    mode: "days",
    days: 7,
    icon: "🗓️",
    title: "Last 7 days",
    text: "A week of context before they joined",
  },
  {
    mode: "days",
    days: 30,
    icon: "🗓️",
    title: "Last 30 days",
    text: "A month of context before they joined",
  },
  {
    mode: "since",
    icon: "🎯",
    title: "From a date…",
    text: "Pick exactly where they start reading",
  },
];

/**
 * Reusable picker: "how much of the earlier chat should they get?"
 * value = { key, mode, days?, since? }
 */
export function HistoryChoice({ value, onChange }) {
  return (
    <div className="history-choice">
      {OPTIONS.map((option) => {
        const key = `${option.mode}-${option.days || ""}`;
        const active = value.key === key;

        return (
          <button
            type="button"
            key={key}
            className={`history-option ${
              active ? "active" : ""
            }`}
            onClick={() =>
              onChange({
                key,
                mode: option.mode,
                days: option.days,
                since: value.since || "",
              })
            }
          >
            <span className="history-icon">{option.icon}</span>

            <span>
              <strong>{option.title}</strong>
              <small>{option.text}</small>
            </span>

            <span className="history-radio" />
          </button>
        );
      })}

      {value.mode === "since" && (
        <input
          type="date"
          className="modal-input"
          value={value.since || ""}
          onChange={(e) =>
            onChange({ ...value, since: e.target.value })
          }
        />
      )}
    </div>
  );
}

// what the API expects
export const toPayload = (value) => {
  const payload = { mode: value.mode };

  if (value.mode === "days") payload.days = value.days;
  if (value.mode === "since") payload.since = value.since;

  return payload;
};

export const DEFAULT_CHOICE = {
  key: "none-",
  mode: "none",
  days: undefined,
  since: "",
};

/**
 * Admin decides how much previous chat one member gets.
 * Works for new joiners, pending requests and later changes.
 */
function HistoryAccessModal({
  group,
  member,
  onClose,
  onDone,
}) {
  const [choice, setChoice] = useState(DEFAULT_CHOICE);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const name = member.user.name;

  // live preview: "this reveals N messages"
  useEffect(() => {
    if (choice.mode === "since" && !choice.since) {
      return;
    }

    let cancelled = false;

    const timer = setTimeout(async () => {
      try {
        const response = await api.get(
          `/groups/${group._id}/members/${member.user._id}/history-preview`,
          { params: toPayload(choice) }
        );

        if (!cancelled) setPreview(response.data);
      } catch {
        if (!cancelled) setPreview(null);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [choice, group._id, member.user._id]);

  const apply = async () => {
    if (choice.mode === "since" && !choice.since) {
      setError("Pick a start date");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = await api.put(
        `/groups/${group._id}/members/${member.user._id}/history`,
        toPayload(choice)
      );

      onDone(response.data, choice);
    } catch (err) {
      setError(errMsg(err, "Could not update access"));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>📖 Chat history for {name}</h2>

          <button onClick={onClose}>✕</button>
        </div>

        <p className="modal-hint">
          Currently: <strong>{historyLabel(member)}</strong>
          {member.historyPending && (
            <span className="pill warn">waiting for you</span>
          )}
          <br />
          Joined {shortDate(member.joinedAt)}. Choose how much
          of the chat from before that {name} can read.
        </p>

        <HistoryChoice value={choice} onChange={setChoice} />

        <div className="history-preview">
          {preview ? (
            preview.count > 0 ? (
              <>
                Reveals <strong>{preview.count}</strong> more
                message{preview.count === 1 ? "" : "s"}
                {" "}(from {shortDate(preview.historyFrom)})
              </>
            ) : (
              "No additional messages would be revealed."
            )
          ) : (
            "…"
          )}
        </div>

        <p className="modal-note">
          🔎 Everyone in the group will see a note that history
          was shared.
        </p>

        {error && <p className="error">{error}</p>}

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>

          <button
            className="btn primary"
            onClick={apply}
            disabled={busy}
          >
            {busy
              ? "Saving..."
              : choice.mode === "none"
              ? "Keep hidden"
              : "Share history"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default HistoryAccessModal;
