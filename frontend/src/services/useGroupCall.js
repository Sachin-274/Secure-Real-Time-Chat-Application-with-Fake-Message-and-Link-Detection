import { useCallback, useEffect, useRef, useState } from "react";

import socket from "./socket";
import { ICE_SERVERS, getMedia } from "./rtc";

const REASONS = {
  busy: "You're already on another call",
  full: "This call is full",
  "not-member": "You're not a member of this group",
  error: "Could not start the call",
};

/**
 * Group voice / video calls (WebRTC mesh).
 * Signalling goes through backend/socket/groupCalls.js.
 *
 * Whoever joins makes an offer to everyone already in the call, so two
 * people never send offers to each other at the same moment.
 */
function useGroupCall() {
  const [call, setCallState] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [peers, setPeers] = useState({});
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [notice, setNotice] = useState("");

  // calls that are running in my groups: groupId -> summary
  const [active, setActive] = useState({});
  const [dismissed, setDismissed] = useState({});

  const callRef = useRef(null);
  const localRef = useRef(null);
  const pending = useRef(null);
  const pcs = useRef(new Map());
  const queued = useRef(new Map());
  const stateRef = useRef({ muted: false, camOff: false });
  const handlers = useRef({});

  const setCall = (value) => {
    callRef.current = value;
    setCallState(value);
  };

  // ---------------- helpers ----------------

  const closePeer = (userId) => {
    const pc = pcs.current.get(userId);

    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      pcs.current.delete(userId);
    }

    queued.current.delete(userId);
  };

  const releaseMedia = () => {
    localRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;

    [...pcs.current.keys()].forEach(closePeer);

    pending.current = null;
    stateRef.current = { muted: false, camOff: false };

    setLocalStream(null);
    setPeers({});
    setMuted(false);
    setCamOff(false);
  };

  const closeCall = (reason) => {
    const current = callRef.current;

    releaseMedia();

    if (!current) return;

    if (reason) {
      const id = current.groupId;
      setCall({ ...current, status: "ended", reason });

      setTimeout(() => {
        if (
          callRef.current?.groupId === id &&
          callRef.current.status === "ended"
        ) {
          setCall(null);
        }
      }, 1800);
    } else {
      setCall(null);
    }
  };

  const patchPeer = (userId, changes) =>
    setPeers((previous) =>
      previous[userId]
        ? { ...previous, [userId]: { ...previous[userId], ...changes } }
        : previous
    );

  const flush = async (userId) => {
    const pc = pcs.current.get(userId);
    if (!pc || !pc.remoteDescription) return;

    const list = queued.current.get(userId) || [];
    queued.current.delete(userId);

    for (const candidate of list) {
      try {
        await pc.addIceCandidate(candidate);
      } catch (error) {
        console.warn("ICE candidate error:", error.message);
      }
    }
  };

  const makePeer = (userId) => {
    const existing = pcs.current.get(userId);
    if (existing) return existing;

    const callId = callRef.current.callId;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const remote = new MediaStream();

    localRef.current
      .getTracks()
      .forEach((track) => pc.addTrack(track, localRef.current));

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit("gcall:signal", {
          callId,
          to: userId,
          data: { candidate: event.candidate },
        });
      }
    };

    pc.ontrack = (event) => {
      const tracks = event.streams[0]
        ? event.streams[0].getTracks()
        : [event.track];

      tracks.forEach((track) => {
        if (!remote.getTracks().includes(track)) remote.addTrack(track);
      });

      patchPeer(userId, { stream: remote, tick: Date.now() });
    };

    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;

      if (state === "connected") patchPeer(userId, { state: "connected" });
      else if (state === "disconnected")
        patchPeer(userId, { state: "reconnecting" });
      else if (state === "failed") patchPeer(userId, { state: "failed" });
    };

    pcs.current.set(userId, pc);
    return pc;
  };

  const offerTo = async (userId) => {
    const callId = callRef.current?.callId;
    if (!callId) return;

    try {
      const pc = makePeer(userId);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      socket.emit("gcall:signal", {
        callId,
        to: userId,
        data: { sdp: pc.localDescription },
      });
    } catch (error) {
      console.error("Offer error:", error);
      patchPeer(userId, { state: "failed" });
    }
  };

  // ---------------- actions ----------------

  const enter = async (event, groupId, groupName, type) => {
    if (callRef.current || pending.current) return;

    setNotice("");

    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }

    try {
      const { stream, audioOnly } = await getMedia(type);

      localRef.current = stream;
      setLocalStream(stream);

      if (audioOnly) {
        setNotice("No camera available - joining with audio only");
      }

      pending.current = { groupId: String(groupId) };

      setCall({
        callId: null,
        groupId: String(groupId),
        groupName,
        type,
        audioOnly,
        status: "joining",
      });

      socket.emit(event, { groupId, type });
    } catch (error) {
      setNotice(error.message);
    }
  };

  const start = (group, type) =>
    enter("gcall:start", group._id, group.name, type);

  const join = (summary) =>
    enter(
      "gcall:join",
      summary.groupId,
      summary.groupName,
      summary.type
    );

  const leave = () => {
    const current = callRef.current;
    if (!current) return;

    if (current.callId && current.status === "active") {
      socket.emit("gcall:leave", { callId: current.callId });
    }

    closeCall();
  };

  const broadcastState = (next) => {
    const current = callRef.current;
    if (!current?.callId) return;

    socket.emit("gcall:state", { callId: current.callId, ...next });
  };

  const toggleMute = () => {
    const next = !muted;

    (localRef.current?.getAudioTracks() || []).forEach(
      (t) => (t.enabled = !next)
    );

    stateRef.current.muted = next;
    setMuted(next);
    broadcastState(stateRef.current);
  };

  const toggleCamera = () => {
    const next = !camOff;

    (localRef.current?.getVideoTracks() || []).forEach(
      (t) => (t.enabled = !next)
    );

    stateRef.current.camOff = next;
    setCamOff(next);
    broadcastState(stateRef.current);
  };

  const dismiss = useCallback((callId) => {
    setDismissed((previous) => ({ ...previous, [callId]: true }));
  }, []);

  // ---------------- socket events (kept fresh through a ref) ----------------

  handlers.current = {
    joined: async ({
      callId,
      groupId,
      groupName,
      type,
      startedAt,
      limit,
      peers: existing,
    }) => {
      const waiting = pending.current;

      // answered by a second tab or after cancelling -> step out again
      if (!waiting || waiting.groupId !== String(groupId)) {
        socket.emit("gcall:leave", { callId });
        return;
      }

      pending.current = null;

      setCall({
        ...callRef.current,
        callId,
        groupId: String(groupId),
        groupName,
        type,
        startedAt,
        limit,
        connectedAt: Date.now(),
        status: "active",
      });

      const seed = {};
      existing.forEach((p) => {
        seed[p.userId] = {
          userId: p.userId,
          name: p.name,
          stream: null,
          muted: !!p.muted,
          camOff: !!p.camOff,
          state: "connecting",
        };
      });
      setPeers(seed);

      // the joiner makes the offers
      for (const p of existing) {
        await offerTo(p.userId);
      }
    },

    peerJoined: ({ callId, userId, name }) => {
      if (callRef.current?.callId !== callId) return;

      setPeers((previous) => ({
        ...previous,
        [userId]: {
          userId,
          name,
          stream: null,
          muted: false,
          camOff: false,
          state: "connecting",
        },
      }));
    },

    peerLeft: ({ callId, userId }) => {
      if (callRef.current?.callId !== callId) return;

      closePeer(userId);

      setPeers((previous) => {
        const copy = { ...previous };
        delete copy[userId];
        return copy;
      });
    },

    signal: async ({ callId, from, data }) => {
      const current = callRef.current;

      if (!current || current.callId !== callId || !localRef.current) {
        return;
      }

      try {
        if (data.sdp) {
          const pc = makePeer(from);

          await pc.setRemoteDescription(data.sdp);
          await flush(from);

          if (data.sdp.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);

            socket.emit("gcall:signal", {
              callId,
              to: from,
              data: { sdp: pc.localDescription },
            });
          }
        } else if (data.candidate) {
          const pc = pcs.current.get(from);

          if (pc?.remoteDescription) {
            await pc.addIceCandidate(data.candidate);
          } else {
            const list = queued.current.get(from) || [];
            list.push(data.candidate);
            queued.current.set(from, list);
          }
        }
      } catch (error) {
        console.error("Group signal error:", error);
      }
    },

    peerState: ({ callId, userId, muted: m, camOff: c }) => {
      if (callRef.current?.callId !== callId) return;
      patchPeer(userId, { muted: !!m, camOff: !!c });
    },

    failed: ({ groupId, reason }) => {
      if (pending.current?.groupId !== String(groupId)) return;

      const message = REASONS[reason] || "Could not join the call";

      releaseMedia();
      setCall(null);
      setNotice(message);
    },

    started: (summary) => {
      setActive((previous) => ({
        ...previous,
        [summary.groupId]: summary,
      }));
    },

    updated: (summary) => {
      setActive((previous) => ({
        ...previous,
        [summary.groupId]: summary,
      }));
    },

    ended: ({ groupId, callId }) => {
      setActive((previous) => {
        const copy = { ...previous };
        delete copy[groupId];
        return copy;
      });

      if (callRef.current?.callId === callId) {
        closeCall("Call ended");
      }
    },

    running: (list) => {
      const map = {};
      list.forEach((summary) => (map[summary.groupId] = summary));
      setActive(map);
    },

    sync: () => socket.emit("gcall:sync"),

    lost: () => {
      if (callRef.current) closeCall("Connection lost");
      setActive({});
    },
  };

  useEffect(() => {
    const on = (name) => (payload) => handlers.current[name]?.(payload);

    const pairs = [
      ["gcall:joined", on("joined")],
      ["gcall:peer-joined", on("peerJoined")],
      ["gcall:peer-left", on("peerLeft")],
      ["gcall:signal", on("signal")],
      ["gcall:state", on("peerState")],
      ["gcall:failed", on("failed")],
      ["gcall:started", on("started")],
      ["gcall:updated", on("updated")],
      ["gcall:ended", on("ended")],
      ["gcall:active", on("running")],
      ["connect", on("sync")],
      ["disconnect", on("lost")],
    ];

    pairs.forEach(([event, fn]) => socket.on(event, fn));

    if (socket.connected) socket.emit("gcall:sync");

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
    peers,
    muted,
    camOff,
    notice,
    active,
    dismissed,
    dismiss,
    start,
    join,
    leave,
    toggleMute,
    toggleCamera,
  };
}

export default useGroupCall;
