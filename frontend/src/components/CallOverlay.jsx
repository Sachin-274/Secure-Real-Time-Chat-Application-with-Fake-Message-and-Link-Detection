import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { formatDuration } from "../utils/media";
import AvatarFill from "./AvatarFill";
import InCallChat from "./InCallChat";

// ---------- small helpers ----------

const bindStream = (stream) => (el) => {
  if (el && el.srcObject !== stream) el.srcObject = stream;
};

// soft ring tone while a call is ringing (silently skipped if blocked)
function useRingtone(active) {
  useEffect(() => {
    if (!active) return;

    let ctx;
    let timer;

    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();

      const beep = () => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.frequency.value = 440;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.8);

        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.85);
      };

      ctx.resume?.();
      beep();
      timer = setInterval(beep, 2200);
    } catch {
      /* autoplay policy - ignore */
    }

    return () => {
      clearInterval(timer);
      ctx?.close?.().catch(() => {});
    };
  }, [active]);
}

function useTimer(since) {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    if (!since) return;

    const tick = () =>
      setSeconds(Math.floor((Date.now() - since) / 1000));

    tick();
    const id = setInterval(tick, 1000);

    return () => clearInterval(id);
  }, [since]);

  return since ? formatDuration(seconds) : "";
}

// ---------- the call screen ----------

/**
 * Module 1 - full-screen voice / video call with a message section.
 */
function CallOverlay({
  call,
  currentUser,
  localStream,
  remoteStream,
  muted,
  camOff,
  onAccept,
  onReject,
  onEnd,
  onToggleMute,
  onToggleCamera,
  locked = false,
}) {
  const rootRef = useRef(null);

  const [chatOpen, setChatOpen] = useState(
    () => window.innerWidth > 900
  );
  const [isFs, setIsFs] = useState(false);

  const isVideo = call.type === "video";
  const incomingRinging =
    call.direction === "in" && call.status === "ringing";
  const outgoingRinging =
    call.direction === "out" && call.status === "ringing";

  useRingtone(incomingRinging || outgoingRinging);

  const elapsed = useTimer(call.connectedAt);

  const statusText =
    call.status === "ended"
      ? call.reason
      : call.status === "active"
      ? elapsed
      : incomingRinging
      ? `Incoming ${isVideo ? "video" : "voice"} call…`
      : outgoingRinging
      ? "Calling…"
      : "Connecting…";

  // browser fullscreen (the overlay already covers the whole window)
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

  // go fullscreen as soon as the call is answered / placed
  useEffect(() => {
    if (call.status === "connecting" || call.status === "active") {
      enterFullscreen();
    }
  }, [call.status, enterFullscreen]);

  // leave fullscreen when the call screen goes away
  useEffect(
    () => () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    },
    []
  );

  const showRemoteVideo =
    isVideo && call.status === "active" && remoteStream;

  // while the chat is locked, the conversation must stay hidden
  const showChat = chatOpen && call.status !== "ended" && !locked;

  return createPortal(
    <div
      className={`call-overlay ${showChat ? "with-chat" : ""}`}
      ref={rootRef}
    >
      <div className="call-stage">
        {/* remote picture / avatar */}
        {showRemoteVideo ? (
          <video
            className="call-remote"
            autoPlay
            playsInline
            ref={bindStream(remoteStream)}
          />
        ) : (
          <div className="call-avatar-wrap">
            <div
              className={`call-avatar ${
                incomingRinging || outgoingRinging ? "pulse" : ""
              }`}
            >
              <AvatarFill user={call.peer} />
            </div>
          </div>
        )}

        {/* voice calls: the sound still needs an element to play in */}
        {!isVideo && remoteStream && (
          <audio autoPlay ref={bindStream(remoteStream)} />
        )}

        <div className="call-top">
          <div className="call-peer">
            <h2>{call.peer.name}</h2>
            <p>
              {isVideo ? "🎥 Video call" : "📞 Voice call"} ·{" "}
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

        {/* my own camera */}
        {isVideo && localStream && call.status !== "ended" && (
          <div className={`call-local ${camOff ? "off" : ""}`}>
            <video
              autoPlay
              playsInline
              muted
              ref={bindStream(localStream)}
            />

            {camOff && <span>📷 Camera off</span>}
          </div>
        )}

        {/* controls */}
        <div className="call-controls">
          {incomingRinging ? (
            <>
              <button
                type="button"
                className="call-btn decline"
                title="Decline"
                onClick={onReject}
              >
                ✖
              </button>

              <button
                type="button"
                className="call-btn accept"
                title="Answer"
                onClick={() => {
                  enterFullscreen();
                  onAccept();
                }}
              >
                {isVideo ? "🎥" : "📞"}
              </button>
            </>
          ) : call.status === "ended" ? null : (
            <>
              <button
                type="button"
                className={`call-btn ${muted ? "off" : ""}`}
                title={muted ? "Unmute" : "Mute"}
                onClick={onToggleMute}
              >
                {muted ? "🔇" : "🎤"}
              </button>

              {isVideo && (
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
                title="End call"
                onClick={onEnd}
              >
                ☎
              </button>
            </>
          )}
        </div>
      </div>

      {showChat && (
        <InCallChat
          mode="user"
          target={call.peer}
          currentUser={currentUser}
        />
      )}
    </div>,
    document.body
  );
}

export default CallOverlay;
