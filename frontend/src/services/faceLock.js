/**
 * Face unlock - runs entirely in this browser.
 *
 *  - the camera picture never leaves the device
 *  - only a 128-number "face print" is kept, in this browser's storage
 *  - matching = distance between the live face print and the saved ones
 *  - a blink is required, so a still photo held up to the camera fails
 *
 * Needs the face-api library + its models. By default they are fetched from
 * a CDN the first time (see VITE_FACE_API_URL / VITE_FACE_MODEL_URL); to work
 * offline, download them and point these two variables at your own copy.
 */

const LIB_URL =
  import.meta.env.VITE_FACE_API_URL ||
  "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.13/dist/face-api.js";

const MODEL_URL =
  import.meta.env.VITE_FACE_MODEL_URL ||
  "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.13/model/";

// lower = stricter. 0.45 keeps look-alikes out while allowing glasses/lighting
const MATCH_DISTANCE = 0.45;
const SAMPLES_TO_ENROL = 4;
const BLINK_CLOSED = 0.2;
const BLINK_OPEN = 0.26;

const storeKey = (userId) => `faceprint:${userId}`;

export const hasFace = (userId) => {
  try {
    return !!localStorage.getItem(storeKey(userId));
  } catch {
    return false;
  }
};

export const removeFace = (userId) => {
  try {
    localStorage.removeItem(storeKey(userId));
  } catch {
    /* ignore */
  }
};

const loadPrints = (userId) => {
  try {
    return JSON.parse(localStorage.getItem(storeKey(userId)) || "[]").map(
      (p) => new Float32Array(p)
    );
  } catch {
    return [];
  }
};

// ---------- library + models (loaded once, on first use) ----------

let loading = null;

const injectScript = (src) =>
  new Promise((resolve, reject) => {
    if (window.faceapi) return resolve();

    const tag = document.createElement("script");
    tag.src = src;
    tag.async = true;
    tag.onload = resolve;
    tag.onerror = () =>
      reject(new Error("Could not load the face recognition library"));
    document.head.appendChild(tag);
  });

export const loadFaceApi = () => {
  if (!loading) {
    loading = (async () => {
      await injectScript(LIB_URL);

      const api = window.faceapi;

      await Promise.all([
        api.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
        api.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
        api.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
      ]);

      return api;
    })().catch((error) => {
      loading = null; // allow another try
      throw error;
    });
  }

  return loading;
};

// ---------- camera ----------

export const startCamera = async (video) => {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera needs https (or http://localhost)");
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 } },
      audio: false,
    });

    video.srcObject = stream;
    await video.play();

    return stream;
  } catch (error) {
    throw new Error(
      error.name === "NotAllowedError"
        ? "Allow camera access to use face unlock"
        : "Could not start the camera"
    );
  }
};

export const stopCamera = (stream, video) => {
  stream?.getTracks().forEach((t) => t.stop());
  if (video) video.srcObject = null;
};

// ---------- detection ----------

const options = (api) =>
  new api.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });

const detect = (api, video) =>
  api
    .detectSingleFace(video, options(api))
    .withFaceLandmarks()
    .withFaceDescriptor();

const distance = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
};

// eye aspect ratio from the 68 landmarks (drops sharply when the eye closes)
const eyeRatio = (points) => {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  return (
    (d(points[1], points[5]) + d(points[2], points[4])) /
    (2 * d(points[0], points[3]))
  );
};

const averageEyes = (landmarks) =>
  (eyeRatio(landmarks.getLeftEye()) +
    eyeRatio(landmarks.getRightEye())) /
  2;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Save the user's face. Takes several pictures, a moment apart.
 * onProgress(done, total, message)
 */
export async function enrolFace(userId, video, onProgress = () => {}) {
  const api = await loadFaceApi();
  const prints = [];

  const prompts = [
    "Look straight at the camera",
    "Turn slightly to the left",
    "Turn slightly to the right",
    "Look straight again",
  ];

  let tries = 0;

  while (prints.length < SAMPLES_TO_ENROL && tries < 60) {
    tries += 1;
    onProgress(prints.length, SAMPLES_TO_ENROL, prompts[prints.length]);

    const result = await detect(api, video);

    if (result) {
      prints.push(Array.from(result.descriptor));
      onProgress(prints.length, SAMPLES_TO_ENROL, "Got it");
      await wait(900); // time to move a little
    } else {
      await wait(300);
    }
  }

  if (prints.length < SAMPLES_TO_ENROL) {
    throw new Error("No face found - move closer and try again");
  }

  localStorage.setItem(storeKey(userId), JSON.stringify(prints));
}

/**
 * Wait for a matching face that also blinks.
 * Resolves when unlocked; rejects on timeout or when cancelled.
 *   onStatus(message)   progress text for the screen
 *   signal              AbortSignal to stop early
 */
export async function matchFace(userId, video, onStatus, signal) {
  const api = await loadFaceApi();
  const saved = loadPrints(userId);

  if (!saved.length) throw new Error("Face unlock isn't set up on this device");

  const deadline = Date.now() + 25000;

  let matched = false;
  let sawClosed = false;
  let strangerFrames = 0;

  onStatus("Look at the camera");

  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("cancelled");

    const result = await detect(api, video);

    if (!result) {
      matched = false;
      sawClosed = false;
      onStatus("Look at the camera");
      await wait(150);
      continue;
    }

    const best = Math.min(
      ...saved.map((print) => distance(print, result.descriptor))
    );

    if (best > MATCH_DISTANCE) {
      strangerFrames += 1;
      matched = false;
      sawClosed = false;
      onStatus(
        strangerFrames > 6
          ? "Face not recognised"
          : "Checking…"
      );
      await wait(200);
      continue;
    }

    strangerFrames = 0;

    if (!matched) {
      matched = true;
      onStatus("Face recognised - now blink");
    }

    const ratio = averageEyes(result.landmarks);

    if (ratio < BLINK_CLOSED) sawClosed = true;
    if (sawClosed && ratio > BLINK_OPEN) return; // blink completed

    await wait(70);
  }

  throw new Error("Face unlock timed out - try again or use your password");
}
