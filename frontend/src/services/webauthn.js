import api from "./api";

/**
 * Fingerprint / Face ID / Windows Hello through the browser's WebAuthn API.
 * The private key never leaves the device; the server only keeps the public
 * key and checks a fresh signature every time you unlock.
 */

const toBuffer = (value) => {
  const base64 = String(value).replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
};

const toBase64Url = (buffer) => {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
};

export const biometricSupport = async () => {
  if (
    !window.PublicKeyCredential ||
    !navigator.credentials?.create ||
    !window.isSecureContext
  ) {
    return false;
  }

  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
};

const explain = (error, fallback) => {
  if (error?.name === "NotAllowedError") {
    return new Error("Biometric check was cancelled or timed out");
  }
  if (error?.name === "InvalidStateError") {
    return new Error("This device is already registered");
  }
  if (error?.name === "SecurityError") {
    return new Error(
      "Biometrics need https (or http://localhost) on the same address you use for the app"
    );
  }
  return new Error(error?.response?.data?.message || fallback);
};

// add this device's fingerprint / face to the account
export async function registerBiometric(password, deviceName) {
  try {
    const { data: options } = await api.post(
      "/lock/webauthn/register-options",
      { password }
    );

    const credential = await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: toBuffer(options.challenge),
        user: { ...options.user, id: toBuffer(options.user.id) },
        excludeCredentials: options.excludeCredentials.map((c) => ({
          ...c,
          id: toBuffer(c.id),
        })),
      },
    });

    const response = credential.response;
    const publicKey = response.getPublicKey?.();
    const alg = response.getPublicKeyAlgorithm?.();

    if (!publicKey || alg === undefined) {
      throw new Error(
        "This browser can't share the key needed for biometric unlock"
      );
    }

    await api.post("/lock/webauthn/register", {
      id: credential.id,
      publicKey: toBase64Url(publicKey),
      alg,
      clientDataJSON: toBase64Url(response.clientDataJSON),
      name: deviceName,
    });
  } catch (error) {
    throw explain(error, "Could not set up biometrics");
  }
}

// ask the device to check the fingerprint / face, then let the server verify
export async function unlockWithBiometric() {
  try {
    const { data: options } = await api.post("/lock/webauthn/auth-options");

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: toBuffer(options.challenge),
        rpId: options.rpId,
        userVerification: "required",
        timeout: options.timeout,
        allowCredentials: options.allowCredentials.map((c) => ({
          ...c,
          id: toBuffer(c.id),
        })),
      },
    });

    const response = assertion.response;

    await api.post("/lock/webauthn/verify", {
      id: assertion.id,
      clientDataJSON: toBase64Url(response.clientDataJSON),
      authenticatorData: toBase64Url(response.authenticatorData),
      signature: toBase64Url(response.signature),
    });
  } catch (error) {
    throw explain(error, "Biometric unlock failed");
  }
}
