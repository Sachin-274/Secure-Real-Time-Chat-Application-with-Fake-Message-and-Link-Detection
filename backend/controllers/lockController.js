const bcrypt = require("bcryptjs");

const User = require("../models/User");
const {
  b64u,
  SUPPORTED_ALGS,
  rpInfo,
  newChallenge,
  checkRegistration,
  verifyAssertion
} = require("../utils/webauthn");

/**
 * CHAT LOCK
 * The chat can be locked behind the account password and/or the device's
 * biometrics (fingerprint, Face ID, Windows Hello - through WebAuthn).
 * Face-camera matching happens on the device only (see the frontend).
 */

// ---------- brute-force protection ----------

const MAX_FAILS = 6;
const WINDOW_MS = 5 * 60 * 1000;

const fails = new Map(); // userId -> { count, first }

const blockedFor = (userId) => {
  const entry = fails.get(userId);
  if (!entry) return 0;

  if (Date.now() - entry.first > WINDOW_MS) {
    fails.delete(userId);
    return 0;
  }

  return entry.count >= MAX_FAILS
    ? Math.ceil((WINDOW_MS - (Date.now() - entry.first)) / 1000)
    : 0;
};

const noteFail = (userId) => {
  const entry = fails.get(userId);

  if (!entry || Date.now() - entry.first > WINDOW_MS) {
    fails.set(userId, { count: 1, first: Date.now() });
  } else {
    entry.count += 1;
  }
};

const tooMany = (res, seconds) =>
  res.status(429).json({
    message: `Too many wrong attempts. Try again in ${Math.ceil(
      seconds / 60
    )} min.`
  });

// ---------- short-lived challenges ----------

const challenges = new Map(); // `${userId}:${purpose}` -> { value, expires }

const issueChallenge = (userId, purpose) => {
  const value = newChallenge();
  challenges.set(`${userId}:${purpose}`, {
    value,
    expires: Date.now() + 2 * 60 * 1000
  });
  return value;
};

// a challenge works once
const takeChallenge = (userId, purpose) => {
  const key = `${userId}:${purpose}`;
  const entry = challenges.get(key);
  challenges.delete(key);

  return entry && entry.expires > Date.now() ? entry.value : null;
};

// ---------- helpers ----------

const loadLock = (userId, extra = "") =>
  User.findById(userId).select(`+chatLock ${extra}`.trim());

const checkPassword = async (userId, password) => {
  if (typeof password !== "string" || !password) return false;

  const user = await User.findById(userId).select("+password");
  if (!user) return false;

  return bcrypt.compare(password, user.password);
};

const shapeLock = (user) => {
  const lock = user.chatLock || {};

  return {
    enabled: !!lock.enabled,
    autoLockMinutes:
      typeof lock.autoLockMinutes === "number"
        ? lock.autoLockMinutes
        : 5,
    biometrics: (lock.credentials || []).map((c) => ({
      id: c.id,
      name: c.name,
      createdAt: c.createdAt
    }))
  };
};

// asks for the account password, with the same brute-force limit
const requirePassword = async (req, res) => {
  const userId = req.user._id.toString();

  const wait = blockedFor(userId);
  if (wait) {
    tooMany(res, wait);
    return false;
  }

  if (!(await checkPassword(userId, req.body.password))) {
    noteFail(userId);
    res.status(401).json({ message: "Wrong password" });
    return false;
  }

  fails.delete(userId);
  return true;
};

// ---------- status + settings ----------

// GET /api/lock/status
exports.getStatus = async (req, res) => {
  try {
    const user = await loadLock(req.user._id);
    res.json(shapeLock(user));
  } catch {
    res.status(500).json({ message: "Unable to load lock settings" });
  }
};

// PUT /api/lock/settings  { enabled?, autoLockMinutes?, password? }
exports.updateSettings = async (req, res) => {
  try {
    const { enabled, autoLockMinutes } = req.body;

    const user = await loadLock(req.user._id);
    const lock = user.chatLock || { credentials: [] };

    const turningOnOrOff =
      typeof enabled === "boolean" &&
      enabled !== !!lock.enabled;

    // turning the lock on/off needs the password
    if (turningOnOrOff && !(await requirePassword(req, res))) return;

    if (typeof enabled === "boolean") lock.enabled = enabled;

    if (autoLockMinutes !== undefined) {
      const minutes = Number(autoLockMinutes);

      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 240) {
        return res
          .status(400)
          .json({ message: "Choose a time between 0 and 240 minutes" });
      }

      lock.autoLockMinutes = Math.round(minutes);
    }

    user.chatLock = lock;
    await user.save();

    res.json(shapeLock(user));
  } catch (error) {
    console.error("Lock settings:", error.message);
    res.status(500).json({ message: "Unable to save lock settings" });
  }
};

// ---------- password unlock ----------

// POST /api/lock/verify-password  { password }
exports.verifyPassword = async (req, res) => {
  try {
    if (!(await requirePassword(req, res))) return;
    res.json({ ok: true });
  } catch {
    res.status(500).json({ message: "Unable to check the password" });
  }
};

// ---------- biometrics (WebAuthn) ----------

// POST /api/lock/webauthn/register-options  { password }
exports.registerOptions = async (req, res) => {
  try {
    if (!(await requirePassword(req, res))) return;

    const user = await loadLock(req.user._id);
    const { rpId, rpName } = rpInfo();

    const existing = (user.chatLock?.credentials || []).map((c) => ({
      type: "public-key",
      id: c.id
    }));

    res.json({
      challenge: issueChallenge(req.user._id, "register"),
      rp: { id: rpId, name: rpName },
      user: {
        id: b64u.encode(Buffer.from(req.user._id.toString())),
        name: user.email,
        displayName: user.name
      },
      pubKeyCredParams: SUPPORTED_ALGS.map((alg) => ({
        type: "public-key",
        alg
      })),
      excludeCredentials: existing,
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        userVerification: "required",
        residentKey: "discouraged"
      },
      attestation: "none",
      timeout: 60000
    });
  } catch {
    res.status(500).json({ message: "Unable to start biometric setup" });
  }
};

// POST /api/lock/webauthn/register
//   { id, publicKey, alg, clientDataJSON, name }
exports.registerCredential = async (req, res) => {
  try {
    const { id, publicKey, alg, clientDataJSON, name } = req.body;

    const challenge = takeChallenge(req.user._id, "register");

    if (!challenge) {
      return res
        .status(400)
        .json({ message: "Setup expired - please try again" });
    }

    if (!id || !publicKey || !clientDataJSON) {
      return res.status(400).json({ message: "Incomplete request" });
    }

    const problem = checkRegistration({
      clientDataJSON,
      challenge,
      publicKey,
      alg
    });

    if (problem) return res.status(400).json({ message: problem });

    const user = await loadLock(req.user._id);
    const lock = user.chatLock || { credentials: [] };

    if (lock.credentials.some((c) => c.id === id)) {
      return res
        .status(400)
        .json({ message: "This device is already registered" });
    }

    if (lock.credentials.length >= 5) {
      return res.status(400).json({
        message: "You can register up to 5 devices - remove one first"
      });
    }

    lock.credentials.push({
      id,
      publicKey,
      alg: Number(alg),
      counter: 0,
      name:
        String(name || "This device").trim().slice(0, 40) ||
        "This device"
    });

    user.chatLock = lock;
    await user.save();

    res.status(201).json(shapeLock(user));
  } catch (error) {
    console.error("Register credential:", error.message);
    res.status(500).json({ message: "Unable to save the biometric" });
  }
};

// POST /api/lock/webauthn/auth-options
exports.authOptions = async (req, res) => {
  try {
    const user = await loadLock(req.user._id);
    const credentials = user.chatLock?.credentials || [];

    if (!credentials.length) {
      return res
        .status(400)
        .json({ message: "No biometric is set up yet" });
    }

    res.json({
      challenge: issueChallenge(req.user._id, "unlock"),
      rpId: rpInfo().rpId,
      allowCredentials: credentials.map((c) => ({
        type: "public-key",
        id: c.id
      })),
      userVerification: "required",
      timeout: 60000
    });
  } catch {
    res.status(500).json({ message: "Unable to start biometric unlock" });
  }
};

// POST /api/lock/webauthn/verify
//   { id, clientDataJSON, authenticatorData, signature }
exports.verifyCredential = async (req, res) => {
  const userId = req.user._id.toString();

  try {
    const wait = blockedFor(userId);
    if (wait) return tooMany(res, wait);

    const { id, clientDataJSON, authenticatorData, signature } =
      req.body;

    const challenge = takeChallenge(userId, "unlock");

    if (!challenge) {
      return res
        .status(400)
        .json({ message: "Request expired - please try again" });
    }

    const user = await loadLock(userId);
    const credential = (user.chatLock?.credentials || []).find(
      (c) => c.id === id
    );

    if (!credential || !clientDataJSON || !authenticatorData || !signature) {
      noteFail(userId);
      return res.status(401).json({ message: "Biometric not recognised" });
    }

    const result = verifyAssertion({
      credential,
      clientDataJSON,
      authenticatorData,
      signature,
      challenge
    });

    if (!result.ok) {
      noteFail(userId);
      return res.status(401).json({ message: result.reason });
    }

    credential.counter = result.counter;
    user.markModified("chatLock");
    await user.save();

    fails.delete(userId);
    res.json({ ok: true });
  } catch (error) {
    console.error("Verify credential:", error.message);
    res.status(500).json({ message: "Unable to check the biometric" });
  }
};

// POST /api/lock/webauthn/:id/remove  { password }
exports.removeCredential = async (req, res) => {
  try {
    if (!(await requirePassword(req, res))) return;

    const user = await loadLock(req.user._id);
    const lock = user.chatLock;

    if (!lock) return res.json(shapeLock(user));

    lock.credentials = lock.credentials.filter(
      (c) => c.id !== req.params.id
    );

    user.chatLock = lock;
    user.markModified("chatLock");
    await user.save();

    res.json(shapeLock(user));
  } catch {
    res.status(500).json({ message: "Unable to remove the biometric" });
  }
};
