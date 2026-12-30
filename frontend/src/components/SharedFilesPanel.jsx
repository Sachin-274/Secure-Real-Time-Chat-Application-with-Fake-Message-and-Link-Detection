import { useMemo, useState } from "react";

import api from "../services/api";
import { clockTime, errMsg, shortDate } from "../utils/format";
import { mediaUrl } from "../utils/media";
import { formatSize, iconFor } from "../utils/files";

const FILTERS = [
  ["all", "All"],
  ["image", "Pictures"],
  ["file", "Documents"],
  ["media", "Audio & video"],
];

/**
 * Everything shared in this chat (from the messages that are loaded).
 */
function SharedFilesPanel({ messages, currentUserId, onClose }) {
  const [filter, setFilter] = useState("all");
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");

  const items = useMemo(
    () =>
      messages
        .filter((m) => m.attachment && !m.isDeleted)
        .filter((m) => {
          const kind = m.attachment.kind;
          if (filter === "all") return true;
          if (filter === "media") return kind === "video" || kind === "audio";
          return kind === filter;
        })
        .reverse(),
    [messages, filter]
  );

  const download = async (message) => {
    setBusyId(message._id);
    setError("");

    try {
      const response = await api.post(
        `/messages/${message._id}/file/access`,
        { mode: "download" }
      );

      const a = document.createElement("a");
      a.href = mediaUrl(response.data.url);
      a.download = response.data.name || "";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      setError(errMsg(err, "Download failed"));
    } finally {
      setBusyId("");
    }
  };

  return (
    <aside className="files-panel">
      <div className="files-head">
        <h3>📁 Shared files</h3>

        <button type="button" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>

      <div className="files-filters">
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={filter === value ? "active" : ""}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div className="inline-notice">{error}</div>}

      <div className="files-list">
        {items.length === 0 && (
          <div className="no-messages">
            Nothing shared here yet.
            <br />
            Use 📎 to send a file.
          </div>
        )}

        {items.map((m) => {
          const att = m.attachment;
          const mine =
            String(m.sender?._id || m.sender) === String(currentUserId);

          return (
            <div className="files-item" key={m._id}>
              <div className="files-thumb">
                {att.kind === "image" && att.preview ? (
                  <img src={att.preview} alt="" />
                ) : (
                  <span>{iconFor(att.originalName, att.kind)}</span>
                )}
              </div>

              <div className="files-info">
                <strong title={att.originalName}>{att.originalName}</strong>

                <small>
                  {formatSize(att.size)} · {mine ? "You" : m.sender?.name} ·{" "}
                  {shortDate(m.createdAt)} {clockTime(m.createdAt)}
                </small>
              </div>

              <button
                type="button"
                onClick={() => download(m)}
                disabled={busyId === m._id}
                title="Download"
              >
                {busyId === m._id ? "…" : "⬇"}
              </button>
            </div>
          );
        })}
      </div>
    </aside>
  );
}

export default SharedFilesPanel;
