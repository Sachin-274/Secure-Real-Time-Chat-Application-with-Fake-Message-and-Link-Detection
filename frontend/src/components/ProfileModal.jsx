import { useRef, useState } from "react";

import api from "../services/api";
import { errMsg } from "../utils/format";
import AvatarFill from "./AvatarFill";

/**
 * Module 2 - edit my profile (name, about, phone, birthday, photo).
 */
function ProfileModal({ user, onClose, onUpdated }) {
  const [form, setForm] = useState({
    name: user.name || "",
    about: user.about || "",
    phone: user.phone || "",
    birthday: user.birthday || "",
  });

  const [photo, setPhoto] = useState(user.profileImage || "");
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const fileRef = useRef(null);

  const today = new Date().toISOString().slice(0, 10);

  const set = (key) => (e) => {
    setSaved(false);
    setForm({ ...form, [key]: e.target.value });
  };

  const pickPhoto = async (e) => {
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

    setPhotoBusy(true);
    setError("");

    try {
      const data = new FormData();
      data.append("photo", file);

      const response = await api.post("/users/me/photo", data);

      setPhoto(response.data.profileImage);
      onUpdated({ profileImage: response.data.profileImage });
    } catch (err) {
      setError(errMsg(err, "Could not upload photo"));
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = async () => {
    setPhotoBusy(true);
    setError("");

    try {
      await api.delete("/users/me/photo");
      setPhoto("");
      onUpdated({ profileImage: "" });
    } catch (err) {
      setError(errMsg(err, "Could not remove photo"));
    } finally {
      setPhotoBusy(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();

    if (form.name.trim().length < 2) {
      setError("Name must be at least 2 characters");
      return;
    }

    setBusy(true);
    setError("");

    try {
      const response = await api.put("/users/me", form);

      onUpdated(response.data);
      setSaved(true);
    } catch (err) {
      setError(errMsg(err, "Could not save profile"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <form
        className="modal profile-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <div className="modal-head">
          <h2>👤 My profile</h2>

          <button type="button" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="profile-photo-row">
          <div className="user-avatar profile-photo">
            <AvatarFill user={{ name: form.name, profileImage: photo }} />

            {photoBusy && (
              <span className="photo-busy">
                <span className="loader small" />
              </span>
            )}
          </div>

          <div className="profile-photo-actions">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              hidden
              onChange={pickPhoto}
            />

            <button
              type="button"
              className="btn primary small"
              disabled={photoBusy}
              onClick={() => fileRef.current?.click()}
            >
              📷 {photo ? "Change photo" : "Upload photo"}
            </button>

            {photo && (
              <button
                type="button"
                className="btn ghost small"
                disabled={photoBusy}
                onClick={removePhoto}
              >
                Remove
              </button>
            )}

            <span className="modal-hint">JPG, PNG, WEBP or GIF · max 5 MB</span>
          </div>
        </div>

        <label className="field-label">Name</label>
        <input
          className="modal-input"
          value={form.name}
          maxLength={40}
          onChange={set("name")}
        />

        <label className="field-label">About</label>
        <input
          className="modal-input"
          placeholder="Hey there! I'm using ChatApp"
          value={form.about}
          maxLength={200}
          onChange={set("about")}
        />

        <label className="field-label">Email</label>
        <input
          className="modal-input"
          value={user.email || ""}
          disabled
        />

        <label className="field-label">
          Phone (only visible to you - you can also sign in with it)
        </label>
        <input
          className="modal-input"
          placeholder="+91 98765 43210"
          value={form.phone}
          maxLength={25}
          onChange={set("phone")}
        />

        <label className="field-label">Birthday</label>
        <input
          className="modal-input"
          type="date"
          max={today}
          value={form.birthday}
          onChange={set("birthday")}
        />
        <span className="modal-hint">
          Friends get a 🎂 reminder on your birthday.
        </span>

        {error && <div className="modal-note error">{error}</div>}
        {saved && !error && (
          <div className="modal-note success">✅ Profile saved</div>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn ghost"
            onClick={onClose}
          >
            Close
          </button>

          <button
            type="submit"
            className="btn primary"
            disabled={busy}
          >
            {busy ? "Saving..." : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default ProfileModal;
