const crypto = require("crypto");

/**
 * Minimal WebAuthn (passkey / fingerprint / Face ID / Windows Hello) helpers.
 * No external library: the browser hands us the public key at registration
 * and we verify every later assertion with Node's built-in crypto.
 *
 * Supported algorithms: ES256 (-7) and RS256 (-257).
 */

const b64u = {
  encode: (buf) =>
    Buffer.from(buf)
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, ""),

  decode: (str) =>
    Buffer.from(
      String(str).replace(/-/g, "+").replace(/_/g, "/"),
      "base64"
    )
};

const SUPPORTED_ALGS = [-7, -257];

// where the frontend runs decides the relying-party id and origin
const rpInfo = () => {
  const clientUrl =
    process.env.WEBAUTHN_ORIGIN ||
    process.env.CLIENT_URL ||
    "http://localhost:5173";

  const url = new URL(clientUrl);

  return {
    origin: url.origin,
    rpId: process.env.WEBAUTHN_RP_ID || url.hostname,
    rpName: "ChatApp"
  };
};

const newChallenge = () => b64u.encode(crypto.randomBytes(32));

const parseClientData = (clientDataJSON) => {
  try {
    return JSON.parse(b64u.decode(clientDataJSON).toString("utf8"));
  } catch {
    return null;
  }
};

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const checkClientData = (clientDataJSON, type, challenge) => {
  const data = parseClientData(clientDataJSON);
  const { origin } = rpInfo();

  if (!data) return "Invalid client data";
  if (data.type !== type) return "Wrong request type";
  if (!safeEqual(data.challenge || "", challenge)) {
    return "Challenge does not match";
  }
  if (data.origin !== origin) return "Unexpected origin";

  return null;
};

// registration: make sure the key we are about to store is usable
const checkRegistration = ({ clientDataJSON, challenge, publicKey, alg }) => {
  const problem = checkClientData(
    clientDataJSON,
    "webauthn.create",
    challenge
  );
  if (problem) return problem;

  if (!SUPPORTED_ALGS.includes(Number(alg))) {
    return "This authenticator type isn't supported";
  }

  try {
    crypto.createPublicKey({
      key: b64u.decode(publicKey),
      format: "der",
      type: "spki"
    });
  } catch {
    return "Invalid public key";
  }

  return null;
};

/**
 * Verify a login (assertion) against the stored credential.
 * Returns { ok: true, counter } or { ok: false, reason }.
 */
const verifyAssertion = ({
  credential,
  clientDataJSON,
  authenticatorData,
  signature,
  challenge
}) => {
  const problem = checkClientData(
    clientDataJSON,
    "webauthn.get",
    challenge
  );
  if (problem) return { ok: false, reason: problem };

  const authData = b64u.decode(authenticatorData);

  if (authData.length < 37) {
    return { ok: false, reason: "Invalid authenticator data" };
  }

  const { rpId } = rpInfo();
  const rpHash = crypto.createHash("sha256").update(rpId).digest();

  if (!crypto.timingSafeEqual(authData.subarray(0, 32), rpHash)) {
    return { ok: false, reason: "Wrong relying party" };
  }

  const flags = authData[32];
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;

  // the fingerprint / face / device PIN must actually have been checked
  if (!userPresent || !userVerified) {
    return { ok: false, reason: "Biometric check was not completed" };
  }

  const counter = authData.readUInt32BE(33);

  if (
    (counter !== 0 || credential.counter !== 0) &&
    counter <= credential.counter
  ) {
    return { ok: false, reason: "Credential looks cloned" };
  }

  const signed = Buffer.concat([
    authData,
    crypto
      .createHash("sha256")
      .update(b64u.decode(clientDataJSON))
      .digest()
  ]);

  let valid = false;

  try {
    const key = crypto.createPublicKey({
      key: b64u.decode(credential.publicKey),
      format: "der",
      type: "spki"
    });

    valid = crypto.verify(
      "sha256",
      signed,
      key,
      b64u.decode(signature)
    );
  } catch {
    valid = false;
  }

  return valid
    ? { ok: true, counter }
    : { ok: false, reason: "Signature check failed" };
};

module.exports = {
  b64u,
  SUPPORTED_ALGS,
  rpInfo,
  newChallenge,
  checkRegistration,
  verifyAssertion
};
