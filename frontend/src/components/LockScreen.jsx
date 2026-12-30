import { useEffect, useRef, useState } from "react";

import api from "../services/api";
import { errMsg } from "../utils/format";
import { unlockWithBiometric } from "../services/webauthn";
import {
  hasFace,
  matchFace,
  startCamera,
  stopCamera,
} from "../services/faceLock";
import AvatarFill from "./AvatarFill";

/**
 * Full-screen lock. Three ways in:
 *   password  - the account password, checked by the server
 *   biometric - fingerprint / Face ID / Windows Hello (WebAuthn, server-verified)
 *   face      - camera face match with a blink check (on this device)
 */
function LockScreen({ user, biometrics, onUnlock, onLogout }) {
  const hasBiometric = biometrics.length > 0;
  const hasFaceId = hasFace(user.id);

  const [method, setMethod] = useState(
    hasBiometric ? "biometric" : hasFaceId ? "face" : "password"
  );
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [shake, setShake] = useState(false);

  const videoRef = useRef(null);
  const passwordRef = useRef(null);

  const fail = (message) => {
    setError(message);
    setShake(true);
    setTimeout(() => setShake(false), 500);
  };

  // ---- password ----
  const submitPassword = async (e) => {
    e.preventDefault();
    if (!password || busy) return;

    setBusy(true);
    setError("");

    try {
      await api.post("/lock/verify-password", { password });
      onUnlock();
    } catch (err) {
      fail(errMsg(err, "Could not check the password"));
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  // ---- biometric ----
  const tryBiometric = async () => {
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      await unlockWithBiometric();
      onUnlock();
    } catch (err) {
      fail(err.message);
    } finally {
      setBusy(false);
    }
  };

  // ---- face (camera runs only while this tab is shown) ----
  useEffect(() => {
    if (method !== "face") return;

    const controller = new AbortController();
    let stream;
    let finished = false;

    (async () => {
      setError("");
      setStatus("Starting camera…");

      try {
        stream = await startCamera(videoRef.current);

        if (controller.signal.aborted) return;

        setStatus("Loading face recognition…");

        await matchFace(
          user.id,
          videoRef.current,
          setStatus,
          controller.signal
        );

        finished = true;
        setStatus("✔ Unlocked");
        onUnlock();
      } catch (err) {
        if (err.message !== "cancelled" && !finished) {
          fail(err.message);
          setStatus("");
        }
      }
    })();

    return () => {
      controller.abort();
      stopCamera(stream, videoRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, user.id]);

  useEffect(() => {
    if (method === "password") passwordRef.current?.focus();
    if (method === "biometric") tryBiometric();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method]);

  const switchTo = (next) => {
    setError("");
    setStatus("");
    setMethod(next);
  };

  return (
    <div className="lock-screen" role="dialog" aria-modal="true">
      <div className={`lock-card ${shake ? "shake" : ""}`}>
        <div className="lock-avatar">
          <AvatarFill user={user} />
          <span className="lock-badge">🔒</span>
        </div>

        <h1>Chat locked</h1>
        <p className="lock-sub">{user.name}</p>

        {method === "password" && (
          <form className="lock-form" onSubmit={submitPassword}>
            <input
              ref={passwordRef}
              type="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-label="Password"
            />

            <button type="submit" disabled={busy || !password}>
              {busy ? "Checking…" : "Unlock"}
            </button>
          </form>
        )}

        {method === "biometric" && (
          <div className="lock-bio">
            <div className={`lock-bio-icon ${busy ? "pulse" : ""}`}>
              🫆
            </div>

            <p>
              {busy
                ? "Waiting for your fingerprint or face…"
                : "Use your fingerprint, face or device screen lock"}
            </p>

            <button type="button" onClick={tryBiometric} disabled={busy}>
              Try again
            </button>
          </div>
        )}

        {method === "face" && (
          <div className="lock-face">
            <div className="lock-face-frame">
              <video ref={videoRef} muted playsInline />
              <span className="lock-face-ring" />
            </div>

            <p className="lock-face-status">{status}</p>
          </div>
        )}

        {error && <p className="lock-error">{error}</p>}

        <div className="lock-methods">
          {method !== "password" && (
            <button type="button" onClick={() => switchTo("password")}>
              🔑 Password
            </button>
          )}

          {hasBiometric && method !== "biometric" && (
            <button type="button" onClick={() => switchTo("biometric")}>
              🫆 Biometric
            </button>
          )}

          {hasFaceId && method !== "face" && (
            <button type="button" onClick={() => switchTo("face")}>
              🙂 Face
            </button>
          )}
        </div>

        <button type="button" className="lock-logout" onClick={onLogout}>
          Sign out instead
        </button>
      </div>
    </div>
  );
}

export default LockScreen;
