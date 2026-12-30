// Shared WebRTC settings for one-to-one and group calls.

export const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

// Behind strict NATs a TURN server is needed - set these in frontend/.env
if (import.meta.env.VITE_TURN_URL) {
  ICE_SERVERS.push({
    urls: import.meta.env.VITE_TURN_URL,
    username: import.meta.env.VITE_TURN_USER,
    credential: import.meta.env.VITE_TURN_PASS,
  });
}

const friendly = (error, type) => {
  if (error.name === "NotAllowedError") {
    return new Error(
      "Allow microphone" +
        (type === "video" ? " and camera" : "") +
        " access to join calls"
    );
  }

  if (error.name === "NotFoundError") {
    return new Error("No microphone or camera found");
  }

  return new Error("Could not start the microphone or camera");
};

/**
 * Microphone (+ camera for video). A video call without a usable camera
 * falls back to audio only instead of failing: result.audioOnly tells you.
 */
export async function getMedia(type) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Calls need a secure page (https or localhost)");
  }

  const audio = { echoCancellation: true, noiseSuppression: true };

  if (type !== "video") {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio,
        video: false,
      });
      return { stream, audioOnly: false };
    } catch (error) {
      throw friendly(error, type);
    }
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio,
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    return { stream, audioOnly: false };
  } catch (error) {
    // no camera / camera blocked -> still let the person talk
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio,
        video: false,
      });
      return { stream, audioOnly: true };
    } catch {
      throw friendly(error, type);
    }
  }
}
