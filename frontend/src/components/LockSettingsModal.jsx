import { useEffect, useRef, useState } from "react";

import api from "../services/api";
import { errMsg } from "../utils/format";
import {
  biometricSupport,
  registerBiometric,
} from "../services/webauthn";
import {
  enrolFace,
  hasFace,
  removeFace,
  startCamera,
  stopCamera,
} from "../services/faceLock";

const TIMES = [
  { value: 0, label: "Only when I open the app" },
  { value: 1, label: "After 1 minute" },
  { value: 5, label: "After 5 minutes" },
  { value: 15, label: "After 15 minutes" },
  { value: 60, label: "After 1 hour" },
];

/**
 * Chat lock settings: turn the lock on, add a fingerprint / face,
 * choose when the chat locks itself.
 */
function LockSettingsModal({ user, lock, onClose }) {
  const { settings, setSettings } = lock;

  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState(null); // { type, text }
  const [bioOk, setBioOk] = useState(null);
  const [faceSaved, setFaceSaved] = useState(hasFace(user.id));

  // face enrolment
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 4, text: "" });
  const videoRef = useRef(null);

  useEffect(() => {
    biometricSupport().then(setBioOk);
  }, []);

  const note = (type, text) => setMessage({ type, text });

  const needPassword = () => {
    if (!password) {
      note("error", "Enter your account password to confirm");
      return false;
    }
    return true;
  };

  const run = async (name, work) => {
    setBusy(name);
    setMessage(null);

    try {
      await work();
    } catch (error) {
      note("error", error.message || errMsg(error));
    } finally {
      setBusy("");
    }
  };

  const toggleLock = () =>
    run("lock", async () => {
      if (!needPassword()) return;

      const response = await api
        .put("/lock/settings", { enabled: !settings.enabled, password })
        .catch((error) => {
          throw new Error(errMsg(error, "Could not change the lock"));
        });

      setSettings(response.data);
      setPassword("");

      note(
        "success",
        response.data.enabled
          ? "Chat lock is on. It will ask for a password the next time."
          : "Chat lock is off"
      );
    });

  const changeTime = (value) =>
    run("time", async () => {
      const response = await api
        .put("/lock/settings", { autoLockMinutes: Number(value) })
        .catch((error) => {
          throw new Error(errMsg(error, "Could not save"));
        });

      setSettings(response.data);
    });

  const addBiometric = () =>
    run("bio", async () => {
      if (!needPassword()) return;

      await registerBiometric(
        password,
        navigator.userAgentData?.platform || "This device"
      );

      const response = await api.get("/lock/status");
      setSettings(response.data);
      setPassword("");

      note("success", "Fingerprint / face unlock added");
    });

  const removeBiometric = (id) =>
    run("bio", async () => {
      if (!needPassword()) return;

      const response = await api
        .post(`/lock/webauthn/${encodeURIComponent(id)}/remove`, {
          password,
        })
        .catch((error) => {
          throw new Error(errMsg(error, "Could not remove it"));
        });

      setSettings(response.data);
      setPassword("");
      note("success", "Removed");
    });

  // ---- face ----
  const startFace = async () => {
    setMessage(null);
    setScanning(true);
    setProgress({ done: 0, total: 4, text: "Starting camera…" });
  };

  useEffect(() => {
    if (!scanning) return;

    let stream;
    let cancelled = false;

    (async () => {
      try {
        stream = await startCamera(videoRef.current);

        await enrolFace(user.id, videoRef.current, (done, total, text) => {
          if (!cancelled) setProgress({ done, total, text });
        });

        if (!cancelled) {
          setFaceSaved(true);
          note("success", "Face saved on this device");
        }
      } catch (error) {
        if (!cancelled) note("error", error.message);
      } finally {
        stopCamera(stream, videoRef.current);
        if (!cancelled) setScanning(false);
      }
    })();

    return () => {
      cancelled = true;
      stopCamera(stream, videoRef.current);
    };
  }, [scanning, user.id]);

  const forgetFace = () => {
    removeFace(user.id);
    setFaceSaved(false);
    note("success", "Face removed from this device");
  };

  const locked = settings.enabled;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal lock-settings"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>🔒 Chat lock</h2>
          <button onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <p className="modal-hint">
          Ask for a password, fingerprint or face before your chats
          can be seen - handy on shared or borrowed devices.
        </p>

        {message && (
          <div className={`modal-note ${message.type}`}>{message.text}</div>
        )}

        <div className="lock-row">
          <div>
            <strong>Lock my chats</strong>
            <small>{locked ? "On" : "Off"}</small>
          </div>

          <button
            type="button"
            className={`switch ${locked ? "on" : ""}`}
            onClick={toggleLock}
            disabled={busy === "lock"}
            aria-pressed={locked}
            aria-label="Toggle chat lock"
          >
            <span />
          </button>
        </div>

        <label className="field-label">
          Account password (needed to change lock settings)
        </label>

        <input
          className="modal-input"
          type="password"
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />

        {locked && (
          <>
            <label className="field-label">Lock again</label>

            <select
              className="modal-input"
              value={settings.autoLockMinutes}
              onChange={(e) => changeTime(e.target.value)}
            >
              {TIMES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>

            <div className="lock-section">
              <h4>🫆 Fingerprint / Face ID / Windows Hello</h4>

              {settings.biometrics.map((b) => (
                <div className="lock-device" key={b.id}>
                  <span>
                    {b.name}
                    <small>
                      added {new Date(b.createdAt).toLocaleDateString()}
                    </small>
                  </span>

                  <button
                    type="button"
                    onClick={() => removeBiometric(b.id)}
                    disabled={busy === "bio"}
                  >
                    Remove
                  </button>
                </div>
              ))}

              {bioOk === false ? (
                <p className="modal-hint">
                  This device or address doesn't support biometrics (it
                  needs https or localhost and a fingerprint / face / PIN
                  set up in the system).
                </p>
              ) : (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={addBiometric}
                  disabled={busy === "bio" || bioOk === null}
                >
                  {busy === "bio" ? "Waiting…" : "＋ Add this device"}
                </button>
              )}
            </div>

            <div className="lock-section">
              <h4>🙂 Face unlock (camera)</h4>

              <p className="modal-hint">
                Your face is matched inside this browser and never
                uploaded. A blink is needed so a photo can't unlock it.
                Set it up on each device you use.
              </p>

              {scanning && (
                <div className="lock-face">
                  <div className="lock-face-frame small">
                    <video ref={videoRef} muted playsInline />
                    <span className="lock-face-ring" />
                  </div>

                  <p className="lock-face-status">
                    {progress.text} ({progress.done}/{progress.total})
                  </p>
                </div>
              )}

              {!scanning && (
                <div className="lock-face-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={startFace}
                  >
                    {faceSaved ? "Scan again" : "＋ Set up face"}
                  </button>

                  {faceSaved && (
                    <button
                      type="button"
                      className="btn danger"
                      onClick={forgetFace}
                    >
                      Remove face
                    </button>
                  )}
                </div>
              )}
            </div>

            <p className="modal-hint">
              Forgot everything? Use your password on the lock screen, or
              sign out and sign in again.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export default LockSettingsModal;
