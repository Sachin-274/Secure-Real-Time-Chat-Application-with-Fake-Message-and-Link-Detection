import { useEffect, useRef, useState } from "react";

import api from "../services/api";

import GroupAvatarFill from "./GroupAvatarFill";

import HistoryAccessModal, {
  DEFAULT_CHOICE,
  HistoryChoice,
  toPayload,
} from "./HistoryAccessModal";

import {
  errMsg,
  GROUP_COLORS,
  GROUP_EMOJIS,
  historyLabel,
  shortDate,
} from "../utils/format";

const POLICY_TEXT = {
  ask: "Ask me each time",
  always: "Share automatically",
  never: "Never share",
};

// ---------------------------------------------------------------
// Admin: add people (and decide right away what they can read)
// ---------------------------------------------------------------

function AddMembersModal({ group, onClose, onAdded, onError }) {
  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const [choice, setChoice] = useState(
    group.historyPolicy === "always"
      ? { key: "all-", mode: "all", since: "" }
      : DEFAULT_CHOICE
  );

  useEffect(() => {
    api
      .get("/users")
      .then((response) => {
        const inside = new Set(
          group.members.map((m) => m.user._id)
        );

        setUsers(
          response.data.filter((u) => !inside.has(u._id))
        );
      })
      .catch(() => {});
  }, [group.members]);

  const toggle = (id) =>
    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id]
    );

  const submit = async () => {
    if (selected.length === 0) return;

    if (choice.mode === "since" && !choice.since) {
      onError("Pick a start date for the shared history");
      return;
    }

    setBusy(true);

    try {
      const response = await api.post(
        `/groups/${group._id}/members`,
        {
          userIds: selected,
          history: toPayload(choice),
        }
      );

      onAdded(response.data);
    } catch (err) {
      onError(errMsg(err, "Could not add members"));
      setBusy(false);
    }
  };

  const visible = users.filter((user) =>
    user.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>➕ Add people</h2>

          <button onClick={onClose}>✕</button>
        </div>

        <input
          className="modal-input"
          placeholder="Search people..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <div className="member-picker">
          {visible.map((user) => (
            <label key={user._id} className="member-check">
              <input
                type="checkbox"
                checked={selected.includes(user._id)}
                onChange={() => toggle(user._id)}
              />

              <span className="mini-avatar">
                {user.name.charAt(0).toUpperCase()}
              </span>

              {user.name}
            </label>
          ))}

          {visible.length === 0 && (
            <p className="modal-hint">
              Everyone is already in this group
            </p>
          )}
        </div>

        <h4 className="modal-section">
          📖 Should they read the earlier chat?
        </h4>

        <HistoryChoice value={choice} onChange={setChoice} />

        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>

          <button
            className="btn primary"
            disabled={busy || selected.length === 0}
            onClick={submit}
          >
            {busy
              ? "Adding..."
              : `Add ${selected.length || ""} ${
                  selected.length === 1 ? "person" : "people"
                }`}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------
// The panel
// ---------------------------------------------------------------

function GroupInfoPanel({
  group,
  currentUser,
  onClose,
  onChanged,
  onNotify,
}) {
  const isAdmin = group.myRole === "admin";
  const me = currentUser.id;

  const [historyTarget, setHistoryTarget] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState(false);

  const [draft, setDraft] = useState({
    name: group.name,
    description: group.description,
  });

  const run = async (request, success) => {
    try {
      const response = await request();

      if (response?.data?._id) onChanged(response.data);
      if (success) onNotify(success);

      return response;
    } catch (error) {
      onNotify(errMsg(error));
      return null;
    }
  };

  const update = (fields, success) =>
    run(() => api.put(`/groups/${group._id}`, fields), success);

  // ---- group photo (admins) ----
  const photoInput = useRef(null);
  const [photoBusy, setPhotoBusy] = useState(false);

  const pickGroupPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      onNotify("Please choose an image file");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      onNotify("Image must be smaller than 5 MB");
      return;
    }

    setPhotoBusy(true);

    const data = new FormData();
    data.append("photo", file);

    await run(
      () => api.post(`/groups/${group._id}/photo`, data),
      "📷 Group photo updated"
    );

    setPhotoBusy(false);
  };

  const removeGroupPhoto = async () => {
    setPhotoBusy(true);

    await run(
      () => api.delete(`/groups/${group._id}/photo`),
      "Group photo removed"
    );

    setPhotoBusy(false);
  };

  const inviteLink = group.inviteCode
    ? `${window.location.origin}/join/${group.inviteCode}`
    : "";

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      onNotify("🔗 Invite link copied");
    } catch {
      onNotify("Could not copy — select the link manually");
    }
  };

  const resetInvite = async () => {
    if (
      !window.confirm(
        "Reset the invite link? The old link will stop working."
      )
    ) {
      return;
    }

    try {
      const response = await api.post(
        `/groups/${group._id}/invite/regenerate`
      );

      onChanged({
        _id: group._id,
        inviteCode: response.data.inviteCode,
      });

      onNotify("Invite link reset");
    } catch (error) {
      onNotify(errMsg(error));
    }
  };

  const changeRole = (member) =>
    run(
      () =>
        api.put(
          `/groups/${group._id}/members/${member.user._id}/role`,
          {
            role: member.role === "admin" ? "member" : "admin",
          }
        ),
      member.role === "admin"
        ? `${member.user.name} is no longer an admin`
        : `${member.user.name} is now an admin`
    );

  const removeMember = (member) => {
    if (
      !window.confirm(`Remove ${member.user.name} from the group?`)
    ) {
      return;
    }

    run(
      () =>
        api.delete(
          `/groups/${group._id}/members/${member.user._id}`
        ),
      `${member.user.name} was removed`
    );
  };

  const leave = async () => {
    if (!window.confirm("Leave this group?")) return;

    await run(() =>
      api.delete(`/groups/${group._id}/members/${me}`)
    );

    onClose();
  };

  const deleteGroup = async () => {
    if (
      !window.confirm(
        "Delete this group and all its messages for everyone? This can't be undone."
      )
    ) {
      return;
    }

    await run(() => api.delete(`/groups/${group._id}`));

    onClose();
  };

  const saveDetails = async () => {
    await update(
      {
        name: draft.name,
        description: draft.description,
      },
      "Group updated"
    );

    setEditing(false);
  };

  const pending = group.members.filter((m) => m.historyPending);

  const mine = group.me;

  const myHistory =
    mine.historyAccess?.mode === "all"
      ? "📚 You can read the full chat history"
      : mine.historyAccess?.mode === "since"
      ? `🗓️ You can read messages since ${shortDate(
          mine.historyFrom
        )}`
      : `✨ You can read messages since you joined (${shortDate(
          mine.joinedAt
        )})`;

  return (
    <aside className="info-panel">
      <div className="info-head">
        <button onClick={onClose} title="Close">
          ✕
        </button>

        <h3>Group info</h3>
      </div>

      <div className="info-scroll">
        {/* ---------- identity ---------- */}

        <div className="info-hero">
          <div
            className="user-avatar group-avatar huge"
            style={{ background: group.color }}
          >
            <GroupAvatarFill group={group} />

            {photoBusy && (
              <span className="photo-busy">
                <span className="loader small" />
              </span>
            )}
          </div>

          {isAdmin && (
            <div className="group-photo-actions">
              <input
                ref={photoInput}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                hidden
                onChange={pickGroupPhoto}
              />

              <button
                type="button"
                className="btn ghost small"
                disabled={photoBusy}
                onClick={() => photoInput.current?.click()}
              >
                📷 {group.photo ? "Change photo" : "Add photo"}
              </button>

              {group.photo && (
                <button
                  type="button"
                  className="btn ghost small"
                  disabled={photoBusy}
                  onClick={removeGroupPhoto}
                >
                  Remove
                </button>
              )}
            </div>
          )}

          {editing ? (
            <div className="info-edit">
              <input
                className="modal-input"
                value={draft.name}
                maxLength={60}
                onChange={(e) =>
                  setDraft({ ...draft, name: e.target.value })
                }
              />

              <input
                className="modal-input"
                value={draft.description}
                maxLength={250}
                placeholder="Description"
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    description: e.target.value,
                  })
                }
              />

              <div className="picker-row">
                {GROUP_EMOJIS.map((emoji) => (
                  <button
                    type="button"
                    key={emoji}
                    className={
                      group.emoji === emoji ? "active" : ""
                    }
                    onClick={() => update({ emoji })}
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              <div className="picker-row">
                {GROUP_COLORS.map((color) => (
                  <button
                    type="button"
                    key={color}
                    className={`swatch ${
                      group.color === color ? "active" : ""
                    }`}
                    style={{ background: color }}
                    onClick={() => update({ color })}
                    aria-label={color}
                  />
                ))}
              </div>

              <div className="modal-actions">
                <button
                  className="btn ghost"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>

                <button
                  className="btn primary"
                  onClick={saveDetails}
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <>
              <h2>{group.name}</h2>

              <p className="info-sub">
                {group.memberCount} member
                {group.memberCount === 1 ? "" : "s"} · created{" "}
                {shortDate(group.createdAt)}
              </p>

              {group.description && (
                <p className="info-desc">{group.description}</p>
              )}

              {isAdmin && (
                <button
                  className="btn ghost small"
                  onClick={() => {
                    setDraft({
                      name: group.name,
                      description: group.description,
                    });
                    setEditing(true);
                  }}
                >
                  ✎ Edit group
                </button>
              )}
            </>
          )}
        </div>

        {/* ---------- my history ---------- */}

        <div className="info-card">
          <h4>📖 Your chat history</h4>

          <p>{myHistory}</p>

          {mine.historyPending && (
            <span className="pill warn">
              ⏳ Waiting for an admin to decide
            </span>
          )}
        </div>

        {/* ---------- admin: pending requests ---------- */}

        {isAdmin && pending.length > 0 && (
          <div className="info-card highlight">
            <h4>🔔 Waiting for your decision</h4>

            {pending.map((member) => (
              <div className="pending-row" key={member.user._id}>
                <span className="mini-avatar">
                  {member.user.name.charAt(0).toUpperCase()}
                </span>

                <span className="pending-name">
                  {member.user.name}
                </span>

                <button
                  className="btn primary small"
                  onClick={() => setHistoryTarget(member)}
                >
                  Review
                </button>
              </div>
            ))}
          </div>
        )}

        {/* ---------- admin: settings ---------- */}

        {isAdmin && (
          <div className="info-card">
            <h4>⚙️ Group settings</h4>

            <label className="field-label">
              When someone new joins
            </label>

            <select
              className="modal-input"
              value={group.historyPolicy}
              onChange={(e) =>
                update({ historyPolicy: e.target.value })
              }
            >
              {Object.entries(POLICY_TEXT).map(([value, text]) => (
                <option key={value} value={value}>
                  📖 {text}
                </option>
              ))}
            </select>

            <label className="switch-row">
              <input
                type="checkbox"
                checked={group.onlyAdminsCanPost}
                onChange={(e) =>
                  update({ onlyAdminsCanPost: e.target.checked })
                }
              />

              <span>
                <strong>📢 Announcement mode</strong>
                <small>Only admins can send messages</small>
              </span>
            </label>

            <label className="field-label">Invite link</label>

            <div className="invite-box">
              <code>{inviteLink}</code>
            </div>

            <div className="modal-actions left">
              <button
                className="btn primary small"
                onClick={copyInvite}
              >
                Copy link
              </button>

              <button
                className="btn ghost small"
                onClick={resetInvite}
              >
                Reset
              </button>
            </div>
          </div>
        )}

        {/* ---------- members ---------- */}

        <div className="info-card">
          <div className="members-head">
            <h4>👥 Members ({group.memberCount})</h4>

            {isAdmin && (
              <button
                className="btn primary small"
                onClick={() => setShowAdd(true)}
              >
                ＋ Add
              </button>
            )}
          </div>

          {group.members.map((member) => {
            const self = member.user._id === me;

            return (
              <div className="member-row" key={member.user._id}>
                <div className="user-avatar mini">
                  {member.user.name.charAt(0).toUpperCase()}

                  {member.user.isOnline && (
                    <span className="online-dot" />
                  )}
                </div>

                <div className="member-text">
                  <strong>
                    {member.user.name}
                    {self && <em> (you)</em>}
                  </strong>

                  {isAdmin && (
                    <small>
                      {historyLabel(member)}
                      {member.historyPending && " · ⏳ waiting"}
                    </small>
                  )}
                </div>

                {member.role === "admin" && (
                  <span className="pill">Admin</span>
                )}

                {isAdmin && (
                  <div className="member-actions">
                    <button
                      title="Chat history access"
                      onClick={() => setHistoryTarget(member)}
                    >
                      📖
                    </button>

                    {!self && (
                      <>
                        <button
                          title={
                            member.role === "admin"
                              ? "Remove admin"
                              : "Make admin"
                          }
                          onClick={() => changeRole(member)}
                        >
                          {member.role === "admin" ? "⬇️" : "⭐"}
                        </button>

                        <button
                          title="Remove from group"
                          onClick={() => removeMember(member)}
                        >
                          ✕
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* ---------- danger zone ---------- */}

        <div className="info-danger">
          <button className="btn danger" onClick={leave}>
            🚪 Leave group
          </button>

          {isAdmin && (
            <button className="btn danger" onClick={deleteGroup}>
              🗑️ Delete group
            </button>
          )}
        </div>
      </div>

      {historyTarget && (
        <HistoryAccessModal
          group={group}
          member={historyTarget}
          onClose={() => setHistoryTarget(null)}
          onDone={(updated, choice) => {
            onChanged(updated);

            onNotify(
              choice.mode === "none"
                ? `${historyTarget.user.name} will only see new messages`
                : `📖 Shared earlier chat with ${historyTarget.user.name}`
            );

            setHistoryTarget(null);
          }}
        />
      )}

      {showAdd && (
        <AddMembersModal
          group={group}
          onClose={() => setShowAdd(false)}
          onError={onNotify}
          onAdded={(updated) => {
            onChanged(updated);
            onNotify("Members added");
            setShowAdd(false);
          }}
        />
      )}
    </aside>
  );
}

export default GroupInfoPanel;
