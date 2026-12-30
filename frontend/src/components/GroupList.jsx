import { useState } from "react";

import { shortTime } from "../utils/format";
import GroupAvatarFill from "./GroupAvatarFill";

function preview(group) {
  const last = group.lastMessage;

  if (!last) return "No messages yet";

  if (last.messageType === "system") return last.text;

  if (last.isDeleted) return "🚫 Message deleted";

  const body =
    last.messageType === "voice"
      ? "🎤 Voice message"
      : last.messageType === "image" && !last.text
      ? "🖼️ Photo"
      : last.messageType === "file" && !last.text
      ? "📎 File"
      : last.text;

  return `${last.senderName ? `${last.senderName}: ` : ""}${body}`;
}

function GroupList({
  groups,
  selectedId,
  onSelect,
  onCreate,
  onJoin,
}) {
  const [search, setSearch] = useState("");

  const filtered = groups.filter((group) =>
    group.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="user-list">
      <div className="sidebar-heading">
        <h2>Groups</h2>

        <div className="heading-actions">
          <button
            className="mini-btn"
            onClick={onJoin}
            title="Join with an invite link"
          >
            🔗 Join
          </button>

          <button
            className="mini-btn primary"
            onClick={onCreate}
            title="Create a new group"
          >
            ＋ New
          </button>
        </div>
      </div>

      <div className="sidebar-search">
        <span>🔍</span>

        <input
          type="text"
          placeholder="Search groups..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="users-scroll">
        {filtered.length === 0 ? (
          <div className="no-users">
            <div>🫂</div>

            <p>
              {groups.length === 0
                ? "No groups yet — create one or join with an invite link"
                : "No groups found"}
            </p>
          </div>
        ) : (
          filtered.map((group) => (
            <div
              key={group._id}
              className={`user-item ${
                selectedId === group._id ? "selected" : ""
              }`}
              onClick={() => onSelect(group)}
            >
              <div
                className="user-avatar group-avatar"
                style={{ background: group.color }}
              >
                <GroupAvatarFill group={group} />
              </div>

              <div className="user-info group-info-text">
                <h3>{group.name}</h3>

                <p>{preview(group)}</p>
              </div>

              <div className="group-meta">
                {group.lastMessage && (
                  <span className="group-time">
                    {shortTime(group.lastMessage.createdAt)}
                  </span>
                )}

                {group.unread > 0 && (
                  <span className="unread-badge">
                    {group.unread}
                  </span>
                )}

                {group.pendingHistoryCount > 0 &&
                  !group.unread && (
                    <span
                      className="unread-badge warn"
                      title="Members waiting for a history decision"
                    >
                      📖 {group.pendingHistoryCount}
                    </span>
                  )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export default GroupList;
