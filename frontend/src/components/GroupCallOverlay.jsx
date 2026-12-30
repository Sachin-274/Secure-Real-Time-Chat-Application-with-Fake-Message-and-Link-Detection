import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { formatDuration } from "../utils/media";
import { nameColor } from "../utils/format";
import AvatarFill from "./AvatarFill";
import InCallChat from "./InCallChat";

const bindStream = (stream) => (el) => {
  if (el && el.srcObject !== stream) el.srcObject = stream;
};

// one shared audio context (browsers limit how many can exist)
let sharedContext = null;

const audioContext = () => {
  if (!sharedContext) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    sharedContext = new Ctx();
  }
  return sharedContext;
};

// true while the person on this stream is talking
function useSpeaking(stream, silenced) {
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!stream || silenced || !stream.getAudioTracks().length) {
      setSpeaking(false);
      return;
    }

    const ctx = audioContext();
    if (!ctx) return;

    let source;
    let analyser;
    let timer;

    try {
      source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);

      timer = setInterval(() => {
        analyser.getByteFrequencyData(data);
        const average =
          data.reduce((sum, value) => sum + value, 0) / data.length;
        setSpeaking(average > 14);
      }, 160);
    } catch {
      /* no speaking indicator - the call still works */
    }

    return () => {
      clearInterval(timer);
      try {
        source?.disconnect();
        analyser?.disconnect();
      } catch {
        /* already disconnected */
      }
      setSpeaking(false);
    };
  }, [stream, silenced]);

  return speaking;
}

const hasLiveVideo = (stream) =>
  !!stream &&
  stream.getVideoTracks().some((track) => track.readyState === "live");

function Tile({ name, user, stream, local, muted, camOff, state }) {
  const speaking = useSpeaking(stream, muted);
  const showVideo = hasLiveVideo(stream) && !camOff;

  return (
    <div
      className={`gtile ${speaking ? "speaking" : ""} ${
        local ? "local" : ""
      }`}
    >
      {showVideo ? (
        <video
          className={local ? "mirror" : ""}
          autoPlay
          playsInline
          muted
          ref={bindStream(stream)}
        />
      ) : (
        <div
          className="gtile-avatar"
          style={{ background: nameColor(name) }}
        >
          <AvatarFill user={user || { name }} />
        </div>
      )}

      {/* the sound of other people (the picture above is muted) */}
      {!local && stream && <audio autoPlay ref={bindStream(stream)} />}

      <div className="gtile-label">
        {muted && <span title="Muted">🔇</span>}
        <strong>{local ? "You" : name}</strong>
      </div>

      {!local && state && state !== "connected" && (
        <div className={`gtile-state ${state}`}>
          {state === "connecting" && "Connecting…"}
          {state === "reconnecting" && "Reconnecting…"}
          {state === "failed" && "Connection lost"}
        </div>
      )}
    </div>
  );
}

function useTimer(since) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!since) return;

    const tick = () =>
      setSeconds(Math.max(0, Math.floor((Date.now() - since) / 1000)));

    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [since]);

  return since ? formatDuration(seconds) : "";
}

/**
 * Full-screen group voice / video call with the group's chat beside it.
 */
function GroupCallOverlay({
  call,
  group,
  currentUser,
  localStream,
  peers,
  muted,
  camOff,
  onLeave,
  onToggleMute,
  onToggleCamera,
  locked = false,
}) {
  const rootRef = useRef(null);

  const [chatOpen, setChatOpen] = useState(() => window.innerWidth > 900);
  const [isFs, setIsFs] = useState(false);

  const isVideo = call.type === "video";
  const elapsed = useTimer(call.connectedAt);

  const list = Object.values(peers);
  const count = list.length + 1;

  const enterFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (el && !document.fullscreenElement && el.requestFullscreen) {
      el.requestFullscreen().catch(() => {});
    }
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      enterFullscreen();
    }
  };

  useEffect(() => {
    const onChange = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () =>
      document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // leave full screen when the call screen goes away
  useEffect(
    () => () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    },
    []
  );

  const statusText =
    call.status === "ended"
      ? call.reason
      : call.status === "joining"
      ? "Connecting…"
      : `${elapsed} · ${count} ${count === 1 ? "person" : "people"}`;

  const showChat = chatOpen && call.status !== "ended" && !locked;

  const canToggleCamera =
    isVideo && !!localStream && localStream.getVideoTracks().length > 0;

  const chatTarget = group || {
    _id: call.groupId,
    name: call.groupName,
  };

  return createPortal(
    <div
      className={`call-overlay gcall ${showChat ? "with-chat" : ""}`}
      ref={rootRef}
    >
      <div className="call-stage gcall-stage">
        <div className="call-top">
          <div className="call-peer">
            <h2>{call.groupName}</h2>
            <p>
              {isVideo ? "🎥 Group video call" : "📞 Group voice call"} ·{" "}
              {statusText}
            </p>
          </div>

          <div className="call-top-actions">
            {!locked && (
              <button
                type="button"
                title={chatOpen ? "Hide messages" : "Show messages"}
                className={chatOpen ? "on" : ""}
                onClick={() => setChatOpen((open) => !open)}
              >
                💬
              </button>
            )}

            <button
              type="button"
              title={isFs ? "Exit full screen" : "Full screen"}
              onClick={toggleFullscreen}
            >
              {isFs ? "⤡" : "⛶"}
            </button>
          </div>
        </div>

        <div
          className="gcall-grid"
          data-count={Math.min(count, 9)}
        >
          <Tile
            local
            name={currentUser.name}
            user={currentUser}
            stream={localStream}
            muted={muted}
            camOff={camOff || !isVideo}
          />

          {list.map((peer) => (
            <Tile
              key={peer.userId}
              name={peer.name || "Member"}
              stream={peer.stream}
              muted={peer.muted}
              camOff={peer.camOff || !isVideo}
              state={peer.state}
            />
          ))}
        </div>

        {call.status === "joining" && (
          <div className="gcall-wait">
            <div className="loader" />
            <p>Joining the call…</p>
          </div>
        )}

        <div className="call-controls">
          {call.status !== "ended" && (
            <>
              <button
                type="button"
                className={`call-btn ${muted ? "off" : ""}`}
                title={muted ? "Unmute" : "Mute"}
                onClick={onToggleMute}
              >
                {muted ? "🔇" : "🎤"}
              </button>

              {canToggleCamera && (
                <button
                  type="button"
                  className={`call-btn ${camOff ? "off" : ""}`}
                  title={camOff ? "Turn camera on" : "Turn camera off"}
                  onClick={onToggleCamera}
                >
                  {camOff ? "🚫" : "📷"}
                </button>
              )}

              <button
                type="button"
                className="call-btn decline"
                title="Leave call"
                onClick={onLeave}
              >
                ☎
              </button>
            </>
          )}
        </div>
      </div>

      {showChat && (
        <InCallChat
          mode="group"
          target={chatTarget}
          currentUser={currentUser}
        />
      )}
    </div>,
    document.body
  );
}

export default GroupCallOverlay;
