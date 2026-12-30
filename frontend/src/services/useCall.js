import { useEffect, useRef, useState } from "react";

import api from "./api";
import socket from "./socket";

const ICE_SERVERS = [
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

const newId = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const REASONS = {
  rejected: "Call declined",
  missed: "No answer",
  cancelled: "Call cancelled",
  ended: "Call ended",
  offline: "User is offline",
  busy: "User is on another call",
  failed: "Connection lost",
};

/**
 * Module 1 - one-to-one voice / video calls (WebRTC).
 * Signalling goes through the socket (see backend/socket/calls.js).
 */
function useCall() {
  const [call, setCallState] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [notice, setNotice] = useState("");

  const callRef = useRef(null);
  const pcRef = useRef(null);
  const localRef = useRef(null);
  const queued = useRef([]);
  const handlers = useRef({});

  const setCall = (value) => {
    callRef.current = value;
    setCallState(value);
  };

  const patch = (changes) => {
    if (!callRef.current) return;
    setCall({ ...callRef.current, ...changes });
  };

  // ---------------- helpers ----------------

  const releaseMedia = () => {
    localRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;

    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }

    queued.current = [];
    setLocalStream(null);
    setRemoteStream(null);
    setMuted(false);
    setCamOff(false);
  };

  const closeCall = (reason) => {
    releaseMedia();

    const current = callRef.current;

    if (!current) return;

    if (reason) {
      // show the result for a moment, then remove the screen
      setCall({ ...current, status: "ended", reason });
      const id = current.callId;

      setTimeout(() => {
        if (callRef.current?.callId === id) setCall(null);
      }, 1800);
    } else {
      setCall(null);
    }
  };

  const getMedia = async (type) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
        "Calls need a secure page (https or localhost)"
      );
    }

    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video:
          type === "video"
            ? { width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
      });
    } catch (error) {
      if (error.name === "NotAllowedError") {
        throw new Error(
          "Allow microphone" +
            (type === "video" ? " and camera" : "") +
            " access to make calls"
        );
      }
      if (error.name === "NotFoundError") {
        throw new Error("No microphone or camera found");
      }
      throw new Error("Could not start the microphone or camera");
    }
  };

  const flushCandidates = async () => {
    const pc = pcRef.current;
    if (!pc || !pc.remoteDescription) return;

    for (const candidate of queued.current) {
      try {
        await pc.addIceCandidate(candidate);
      } catch (error) {
        console.warn("ICE candidate error:", error.message);
      }
    }

    queued.current = [];
  };

  const createPeer = (callId) => {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const remote = new MediaStream();

    localRef.current
      .getTracks()
      .forEach((track) => pc.addTrack(track, localRef.current));

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit("call:signal", {
          callId,
          data: { candidate: event.candidate },
        });
      }
    };

    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => {
        if (!remote.getTracks().includes(track)) {
          remote.addTrack(track);
        }
      });
      if (!event.streams[0]) remote.addTrack(event.track);
      setRemoteStream(remote);
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;

      if (state === "connected") {
        if (callRef.current?.status !== "active") {
          patch({ status: "active", connectedAt: Date.now() });
        }
      } else if (state === "failed") {
        socket.emit("call:end", { callId });
        closeCall("failed");
      }
    };

    setRemoteStream(remote);
    pcRef.current = pc;
    return pc;
  };

  // ---------------- actions ----------------

  const startCall = async (peer, type) => {
    if (callRef.current) return;

    setNotice("");

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }

    try {
      const stream = await getMedia(type);

      localRef.current = stream;
      setLocalStream(stream);

      const callId = newId();

      setCall({
        callId,
        peer,
        type,
        direction: "out",
        status: "ringing",
      });

      socket.emit("call:invite", { to: peer._id, type, callId });
    } catch (error) {
      setNotice(error.message);
    }
  };

  const accept = async () => {
    const current = callRef.current;
    if (!current || current.direction !== "in") return;

    try {
      const stream = await getMedia(current.type);

      localRef.current = stream;
      setLocalStream(stream);

      createPeer(current.callId);
      patch({ status: "connecting" });

      socket.emit("call:accept", { callId: current.callId });
    } catch (error) {
      setNotice(error.message);
      socket.emit("call:reject", { callId: current.callId });
      closeCall();
    }
  };

  const reject = () => {
    const current = callRef.current;
    if (!current) return;

    socket.emit("call:reject", { callId: current.callId });
    closeCall();
  };

  const end = () => {
    const current = callRef.current;
    if (!current) return;

    if (current.status !== "ended") {
      socket.emit("call:end", { callId: current.callId });
    }
    closeCall();
  };

  const toggleMute = () => {
    const tracks = localRef.current?.getAudioTracks() || [];
    const next = !muted;
    tracks.forEach((t) => (t.enabled = !next));
    setMuted(next);
  };

  const toggleCamera = () => {
    const tracks = localRef.current?.getVideoTracks() || [];
    const next = !camOff;
    tracks.forEach((t) => (t.enabled = !next));
    setCamOff(next);
  };

  // ---------------- socket events (kept fresh through a ref) ----------------

  handlers.current = {
    incoming: async ({ callId, from, fromName, type }) => {
      if (callRef.current) return;

      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }

      setNotice("");

      setCall({
        callId,
        peer: { _id: from, name: fromName },
        type,
        direction: "in",
        status: "ringing",
      });

      // add the profile photo once we have it
      try {
        const response = await api.get(`/users/${from}`);
        if (callRef.current?.callId === callId) {
          patch({ peer: response.data });
        }
      } catch {
        /* the name is enough */
      }
    },

    accepted: async ({ callId }) => {
      const current = callRef.current;
      if (!current || current.callId !== callId) return;

      try {
        patch({ status: "connecting" });

        const pc = createPeer(callId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);

        socket.emit("call:signal", {
          callId,
          data: { sdp: pc.localDescription },
        });
      } catch (error) {
        console.error("Offer error:", error);
        socket.emit("call:end", { callId });
        closeCall("failed");
      }
    },

    signal: async ({ callId, data }) => {
      const current = callRef.current;
      if (!current || current.callId !== callId) return;

      try {
        if (data.sdp) {
          const pc = pcRef.current;
          if (!pc) return;

          await pc.setRemoteDescription(data.sdp);
          await flushCandidates();

          if (data.sdp.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);

            socket.emit("call:signal", {
              callId,
              data: { sdp: pc.localDescription },
            });
          }
        } else if (data.candidate) {
          if (pcRef.current?.remoteDescription) {
            await pcRef.current.addIceCandidate(data.candidate);
          } else {
            queued.current.push(data.candidate);
          }
        }
      } catch (error) {
        console.error("Signal error:", error);
      }
    },

    ended: ({ callId, reason }) => {
      if (callRef.current?.callId !== callId) return;
      closeCall(REASONS[reason] || "Call ended");
    },

    failed: ({ callId, reason }) => {
      if (callRef.current?.callId !== callId) return;
      closeCall(REASONS[reason] || "Call failed");
    },
  };

  useEffect(() => {
    const on = (name) => (payload) =>
      handlers.current[name]?.(payload);

    const pairs = [
      ["call:incoming", on("incoming")],
      ["call:accepted", on("accepted")],
      ["call:signal", on("signal")],
      ["call:ended", on("ended")],
      ["call:failed", on("failed")],
    ];

    pairs.forEach(([event, fn]) => socket.on(event, fn));

    return () => {
      pairs.forEach(([event, fn]) => socket.off(event, fn));
      releaseMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(id);
  }, [notice]);

  return {
    call,
    localStream,
    remoteStream,
    muted,
    camOff,
    notice,
    startCall,
    accept,
    reject,
    end,
    toggleMute,
    toggleCamera,
  };
}

export default useCall;
