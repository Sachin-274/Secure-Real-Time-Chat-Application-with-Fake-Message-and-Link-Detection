import { useEffect, useRef, useState } from "react";

import { clockTime, nameColor } from "../utils/format";
import { hrefOf, splitLinks } from "../utils/links";
import { formatDuration, mediaUrl } from "../utils/media";
import FileMessage from "./FileMessage";
import LinkClickDialog from "./LinkClickDialog";

export const QUICK_REACTIONS = [
  "👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉",
];

// ---------- Module 4: link warnings ----------

const LEVEL = {
  blocked: {
    icon: "⛔",
    title: "Dangerous link detected",
  },
  suspicious: {
    icon: "⚠️",
    title: "Suspicious link - be careful",
  },
};

// Every link in a message opens a pop-up first: the link is scanned again
// and the person chooses to open it or not.
function useLinkGuard(message) {
  const [pending, setPending] = useState(null);

  const scans = {};

  (message.linkScan || []).forEach((scan) => {
    scans[scan.url] = scan;
  });

  const open = (url) => setPending(url);

  const dialog = pending ? (
    <LinkClickDialog
      url={pending}
      stored={scans[pending] || null}
      senderName={message.sender?.name}
      onClose={() => setPending(null)}
    />
  ) : null;

  return { scans, open, dialog };
}

function LinkedText({ text, guard }) {
  return splitLinks(text).map((part, index) => {
    if (part.type === "text") {
      return <span key={index}>{part.value}</span>;
    }

    const scan = guard.scans[part.value];

    return (
      <button
        key={index}
        type="button"
        className={`msg-link ${scan ? `risky ${scan.status}` : ""}`}
        title={
          scan
            ? "This link was flagged - click for details"
            : "Click to check this link before opening it"
        }
        onClick={() => guard.open(part.value)}
      >
        {scan ? `${LEVEL[scan.status].icon} ` : ""}
        {part.value}
      </button>
    );
  });
}

function LinkWarning({ message }) {
  const scans = message.linkScan || [];

  if (!scans.length || message.isDeleted) return null;

  const worst = scans.some((s) => s.status === "blocked")
    ? "blocked"
    : "suspicious";

  return (
    <div className={`link-warning ${worst}`}>
      <div className="link-warning-title">
        {LEVEL[worst].icon} {LEVEL[worst].title}
      </div>

      {scans.map((scan) => (
        <div key={scan.url} className="link-warning-item">
          <code>{scan.url}</code>

          <ul>
            {scan.reasons.slice(0, 4).map((reason, i) => (
              <li key={i}>{reason}</li>
            ))}
          </ul>
        </div>
      ))}

      <div className="link-warning-tip">
        Never share passwords, OTPs or card details through links you
        don't trust.
      </div>
    </div>
  );
}

// ---------- pieces ----------

function ReplyQuote({ replyTo, currentUserId }) {
  if (!replyTo) return null;

  let author = "";
  let body = "";

  if (replyTo.hidden) {
    body = "🔒 Earlier message (before your chat history)";
  } else if (replyTo.isDeleted) {
    body = "🚫 Message deleted";
  } else {
    const sender = replyTo.sender;
    const mine =
      String(sender?._id || sender) === String(currentUserId);

    author = mine ? "You" : sender?.name || "";
    body =
      replyTo.messageType === "voice"
        ? "🎤 Voice message"
        : replyTo.messageType === "image"
        ? `🖼️ Photo${replyTo.text ? ` · ${replyTo.text}` : ""}`
        : replyTo.messageType === "file"
        ? `📎 File${replyTo.text ? ` · ${replyTo.text}` : ""}`
        : replyTo.text;
  }

  return (
    <div className="reply-quote">
      {author && <strong>{author}</strong>}

      <span>{body}</span>
    </div>
  );
}

function MeetingCard({ message, guard }) {
  const meta = message.meta || {};
  const starts = meta.startsAt ? new Date(meta.startsAt) : null;

  const scan = meta.link ? guard.scans[meta.link] : null;

  return (
    <div className={`event-card meeting ${meta.reminder ? "reminder" : ""}`}>
      <div className="event-head">
        <span className="event-icon">{meta.reminder ? "⏰" : "📅"}</span>

        <div>
          <strong>{meta.title || "Meeting"}</strong>
          {meta.reminder && <em>Reminder</em>}
        </div>
      </div>

      {starts && (
        <div className="event-row">
          🕒{" "}
          {starts.toLocaleString([], {
            weekday: "long",
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </div>
      )}

      {meta.location && (
        <div className="event-row">📍 {meta.location}</div>
      )}

      {message.text && !meta.reminder && (
        <div className="event-row note">{message.text}</div>
      )}

      {meta.link && (
        <button
          type="button"
          className={`event-join ${scan ? scan.status : ""}`}
          onClick={() => guard.open(meta.link)}
        >
          {scan ? `${LEVEL[scan.status].icon} Join (flagged link)` : "🔗 Join meeting"}
        </button>
      )}
    </div>
  );
}

function Message({
  message,
  currentUser,
  isGroup,
  isAdmin,
  highlight,
  onReply,
  onEdit,
  onDelete,
  onReact,
}) {
  const [picker, setPicker] = useState(false);
  const rowRef = useRef(null);

  const guard = useLinkGuard(message);

  // close the reaction picker when clicking elsewhere
  useEffect(() => {
    if (!picker) return;

    const close = (event) => {
      if (!rowRef.current?.contains(event.target)) {
        setPicker(false);
      }
    };

    document.addEventListener("mousedown", close);

    return () =>
      document.removeEventListener("mousedown", close);
  }, [picker]);

  // ---------- system notices ----------

  if (message.messageType === "system") {
    return (
      <div className="system-row">
        <span>{message.text}</span>
      </div>
    );
  }

  // ---------- call log ----------

  if (message.messageType === "call") {
    const missed = /^(Missed|Declined)/.test(message.text);
    const icon = message.meta?.callType === "video" ? "🎥" : "📞";

    return (
      <div className="system-row">
        <span className={missed ? "call-log missed" : "call-log"}>
          {missed ? "↙" : icon} {message.text}
          {message.duration > 0 &&
            ` · ${formatDuration(message.duration)}`}
          {" · "}
          {clockTime(message.createdAt)}
        </span>
      </div>
    );
  }

  const senderId = message.sender?._id?.toString();
  const currentUserId = currentUser?.id?.toString();
  const isMine = senderId === currentUserId;

  const canEdit =
    isMine &&
    !message.isDeleted &&
    message.messageType === "text";

  const canDelete =
    !message.isDeleted && (isMine || (isGroup && isAdmin));

  // group reactions by emoji
  const reactions = {};

  (message.reactions || []).forEach((reaction) => {
    const id = reaction.user?._id || reaction.user;

    if (!reactions[reaction.emoji]) {
      reactions[reaction.emoji] = { names: [], mine: false };
    }

    reactions[reaction.emoji].names.push(
      reaction.user?.name || ""
    );

    if (String(id) === currentUserId) {
      reactions[reaction.emoji].mine = true;
    }
  });

  const type = message.messageType;

  let body;

  if (message.isDeleted) {
    body = (
      <div className="message-text deleted">
        🚫 This message was deleted
      </div>
    );
  } else if (type === "voice") {
    body = (
      <div className="voice-note">
        <span className="voice-icon">🎤</span>

        <audio
          controls
          preload="metadata"
          src={mediaUrl(message.mediaUrl)}
        />

        {message.duration > 0 && (
          <span className="voice-len">
            {formatDuration(message.duration)}
          </span>
        )}
      </div>
    );
  } else if (
    (type === "image" || type === "file") &&
    message.attachment
  ) {
    body = (
      <div className="att-wrap">
        <FileMessage
          message={message}
          isMine={isMine}
          currentUserId={currentUserId}
        />

        {message.text && (
          <div className="message-text att-caption">
            <LinkedText text={message.text} guard={guard} />
          </div>
        )}
      </div>
    );
  } else if (type === "meeting") {
    body = <MeetingCard message={message} guard={guard} />;
  } else if (type === "birthday") {
    body = (
      <div className="event-card birthday">
        <div className="confetti">🎉 🎈 🎂 🎈 🎉</div>
        <div className="message-text">
          <LinkedText text={message.text} guard={guard} />
        </div>
      </div>
    );
  } else {
    body = (
      <div className="message-text">
        <LinkedText text={message.text} guard={guard} />
      </div>
    );
  }

  return (
    <div
      ref={rowRef}
      className={`message-row ${
        isMine ? "mine" : "received"
      } ${highlight ? "found" : ""}`}
    >
      <div className="message-bubble">
        {/* hover toolbar */}

        {!message.isDeleted && (
          <div className="message-tools">
            <button
              title="React"
              onClick={() => setPicker((open) => !open)}
            >
              😊
            </button>

            <button title="Reply" onClick={() => onReply(message)}>
              ↩
            </button>

            {canEdit && (
              <button title="Edit" onClick={() => onEdit(message)}>
                ✎
              </button>
            )}

            {canDelete && (
              <button
                title="Delete"
                onClick={() => onDelete(message)}
              >
                🗑
              </button>
            )}
          </div>
        )}

        {picker && (
          <div className="reaction-picker">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                onClick={() => {
                  onReact(message, emoji);
                  setPicker(false);
                }}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {isGroup && !isMine && (
          <div
            className="message-author"
            style={{ color: nameColor(message.sender?.name) }}
          >
            {message.sender?.name}
          </div>
        )}

        <ReplyQuote
          replyTo={message.replyTo}
          currentUserId={currentUserId}
        />

        {body}

        <LinkWarning message={message} />

        {guard.dialog}

        <div className="message-meta">
          {message.isEdited && !message.isDeleted && (
            <span>edited</span>
          )}

          <span>{clockTime(message.createdAt)}</span>

          {isMine && !isGroup && !message.isDeleted && (
            <span
              className={`message-ticks ${
                message.isRead
                  ? "read"
                  : message.isDelivered
                  ? "delivered"
                  : "sent"
              }`}
            >
              {message.isRead || message.isDelivered
                ? "✓✓"
                : "✓"}
            </span>
          )}
        </div>

        {Object.keys(reactions).length > 0 && (
          <div className="reaction-bar">
            {Object.entries(reactions).map(([emoji, info]) => (
              <button
                key={emoji}
                className={info.mine ? "mine" : ""}
                title={info.names.filter(Boolean).join(", ")}
                onClick={() => onReact(message, emoji)}
              >
                {emoji} {info.names.length}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default Message;
