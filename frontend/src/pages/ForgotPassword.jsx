import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import api from "../services/api";
import { errMsg } from "../utils/format";

const COOLDOWN = 60;

/**
 * Module 1 - forgot password.
 *   step 1: enter e-mail or phone  -> a 6-digit code is e-mailed
 *   step 2: enter code + new password
 */
function ForgotPassword() {
  const navigate = useNavigate();

  const [step, setStep] = useState(1);
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const [info, setInfo] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [done, setDone] = useState(false);

  // "send again" countdown
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const requestCode = async (e) => {
    e?.preventDefault();

    setError("");
    setInfo("");
    setBusy(true);

    try {
      const response = await api.post("/auth/forgot-password", {
        identifier: identifier.trim(),
      });

      setInfo(response.data.message);
      setStep(2);
      setWait(COOLDOWN);
    } catch (err) {
      setError(errMsg(err, "Could not send the code"));
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (e) => {
    e.preventDefault();

    setError("");

    if (password.length < 6) {
      setError("Password must contain at least 6 characters");
      return;
    }

    if (password !== confirm) {
      setError("The two passwords don't match");
      return;
    }

    setBusy(true);

    try {
      await api.post("/auth/reset-password", {
        identifier: identifier.trim(),
        code: code.trim(),
        password,
      });

      // any old session is no longer valid
      localStorage.removeItem("token");
      localStorage.removeItem("user");

      setDone(true);
      setTimeout(() => navigate("/login"), 2500);
    } catch (err) {
      setError(errMsg(err, "Could not reset the password"));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <div className="auth-logo">✅</div>
          <h1>Password changed</h1>
          <p className="subtitle">
            Taking you to the sign in page…
          </p>
          <p className="auth-link">
            <Link to="/login">Sign in now</Link>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-logo">🔑</div>

        <h1>Forgot password?</h1>

        <p className="subtitle">
          {step === 1
            ? "Enter your email or phone number and we'll send a reset code to your account's email"
            : "Enter the 6-digit code and choose a new password"}
        </p>

        {step === 1 ? (
          <form onSubmit={requestCode}>
            <input
              type="text"
              inputMode="email"
              placeholder="Email or phone number"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              required
              autoFocus
            />

            <button type="submit" disabled={busy}>
              {busy ? "Sending..." : "Send reset code"}
            </button>
          </form>
        ) : (
          <form onSubmit={resetPassword}>
            {info && <p className="auth-info">{info}</p>}

            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="6-digit code"
              maxLength={6}
              value={code}
              onChange={(e) =>
                setCode(e.target.value.replace(/\D/g, ""))
              }
              required
              autoFocus
            />

            <input
              type="password"
              autoComplete="new-password"
              placeholder="New password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            <input
              type="password"
              autoComplete="new-password"
              placeholder="Confirm new password"
              minLength={6}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />

            <button
              type="submit"
              disabled={busy || code.length !== 6}
            >
              {busy ? "Saving..." : "Change password"}
            </button>

            <button
              type="button"
              className="auth-secondary"
              disabled={busy || wait > 0}
              onClick={requestCode}
            >
              {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
            </button>
          </form>
        )}

        {error && <p className="error">{error}</p>}

        <p className="auth-link">
          Remembered it? <Link to="/login">Back to sign in</Link>
        </p>
      </div>
    </div>
  );
}

export default ForgotPassword;
