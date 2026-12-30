import { useEffect, useRef, useState } from "react";

import api from "../services/api";

import {
  errMsg,
  GROUP_COLORS,
  GROUP_EMOJIS,
} from "../utils/format";

const POLICIES = [
  {
    value: "ask",
    title: "Ask me each time",
    text: "New members start fresh; admins get a prompt to share history",
  },
  {
    value: "always",
    title: "Share automatically",
    text: "New members can read the full chat history",
  },
  {
    value: "never",
    title: "Never share",
    text: "New members only see messages after they join",
  },
];

function CreateGroupModal({ onClose, onCreated }) {
  const [form, setForm] = useState({
    name: "",
    description: "",
    emoji: GROUP_EMOJIS[0],
    color: GROUP_COLORS[0],
    historyPolicy: "ask",
    onlyAdminsCanPost: false,
  });

  const [users, setUsers] = useState([]);
  const [selected, setSelected] = useState([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // optional group photo (uploaded right after the group is created)
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const photoInput = useRef(null);

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview("");
      return;
    }

    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);

    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  const pickPhoto = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setError("Please choose an image file");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("Image must be smaller than 5 MB");
      return;
    }

    setError("");
    setPhotoFile(file);
  };

  useEffect(() => {
    api
      .get("/users")
      .then((response) => setUsers(response.data))
      .catch(() => {});
  }, []);

  const toggle = (id) =>
    setSelected((previous) =>
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id]
    );

  const submit = async (e) => {
    e.preventDefault();

    if (!form.name.trim()) {
      setError("Give your group a name");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = await api.post("/groups", {
        ...form,
        memberIds: selected,
      });

      let created = response.data;

      if (photoFile) {
        try {
          const data = new FormData();
          data.append("photo", photoFile);

          const withPhoto = await api.post(
            `/groups/${created._id}/photo?silent=1`,
            data
          );

          created = withPhoto.data;
        } catch {
          // the group exists - the photo can be added from Group info
        }
      }

      onCreated(created);
    } catch (err) {
      setError(errMsg(err, "Could not create group"));
      setBusy(false);
    }
  };

  const visible = users.filter((user) =>
    user.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="modal-head">
          <h2>✨ New group</h2>

          <button type="button" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="group-preview-row">
          <div
            className="user-avatar group-avatar big"
            style={{ background: form.color }}
          >
            {photoPreview ? (
              <img
                className="avatar-img"
                src={photoPreview}
                alt=""
                draggable={false}
              />
            ) : (
              form.emoji
            )}
          </div>

          <div className="group-preview-fields">
            <input
              className="modal-input"
              placeholder="Group name"
              maxLength={60}
              value={form.name}
              onChange={(e) =>
                setForm({ ...form, name: e.target.value })
              }
              autoFocus
            />

            <input
              className="modal-input"
              placeholder="Description (optional)"
              maxLength={250}
              value={form.description}
              onChange={(e) =>
                setForm({
                  ...form,
                  description: e.target.value,
                })
              }
            />
          </div>
        </div>

        <div className="group-photo-actions left">
          <input
            ref={photoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            hidden
            onChange={pickPhoto}
          />

          <button
            type="button"
            className="btn ghost small"
            onClick={() => photoInput.current?.click()}
          >
            📷 {photoFile ? "Change photo" : "Add group photo"}
          </button>

          {photoFile && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setPhotoFile(null)}
            >
              Remove
            </button>
          )}
        </div>

        <div className="picker-row">
          {GROUP_EMOJIS.map((emoji) => (
            <button
              type="button"
              key={emoji}
              className={form.emoji === emoji ? "active" : ""}
              onClick={() => setForm({ ...form, emoji })}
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
                form.color === color ? "active" : ""
              }`}
              style={{ background: color }}
              onClick={() => setForm({ ...form, color })}
              aria-label={color}
            />
          ))}
        </div>

        <h4 className="modal-section">
          Add people ({selected.length})
        </h4>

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
            <p className="modal-hint">No people found</p>
          )}
        </div>

        <h4 className="modal-section">
          📖 When someone new joins later…
        </h4>

        <div className="policy-list">
          {POLICIES.map((policy) => (
            <label
              key={policy.value}
              className={`policy-item ${
                form.historyPolicy === policy.value
                  ? "active"
                  : ""
              }`}
            >
              <input
                type="radio"
                name="policy"
                checked={form.historyPolicy === policy.value}
                onChange={() =>
                  setForm({
                    ...form,
                    historyPolicy: policy.value,
                  })
                }
              />

              <span>
                <strong>{policy.title}</strong>
                <small>{policy.text}</small>
              </span>
            </label>
          ))}
        </div>

        <label className="switch-row">
          <input
            type="checkbox"
            checked={form.onlyAdminsCanPost}
            onChange={(e) =>
              setForm({
                ...form,
                onlyAdminsCanPost: e.target.checked,
              })
            }
          />

          <span>
            <strong>📢 Announcement mode</strong>
            <small>Only admins can send messages</small>
          </span>
        </label>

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
            disabled={busy}
          >
            {busy ? "Creating..." : "Create group"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default CreateGroupModal;
