import { useEffect } from "react";

const label = (type) => (type === "video" ? "video" : "voice");

/**
 * Small card that appears when somebody starts a call in one of my groups.
 * It rings softly for a few seconds; "Join" enters the call.
 */
export function IncomingGroupCall({ summary, onJoin, onDismiss }) {
  // soft ring (silently skipped when the browser blocks audio)
  useEffect(() => {
    let ctx;
    let timer;
    let stopped = false;

    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();

      const beep = () => {
        if (stopped) return;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.frequency.value = 523;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(
          0.1,
          ctx.currentTime + 0.05
        );
        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          ctx.currentTime + 0.6
        );

        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.65);
      };

      ctx.resume?.();
      beep();
      timer = setInterval(beep, 2400);

      // ring for ~15 seconds, the card stays until answered
      setTimeout(() => clearInterval(timer), 15000);
    } catch {
      /* ignore */
    }

    return () => {
      stopped = true;
      clearInterval(timer);
      ctx?.close?.().catch(() => {});
    };
  }, []);

  return (
    <div className="gcall-incoming" role="alert">
      <div className="gcall-incoming-icon">
        {summary.type === "video" ? "🎥" : "📞"}
      </div>

      <div className="gcall-incoming-text">
        <strong>{summary.groupName}</strong>
        <span>
          {summary.startedByName} started a group {label(summary.type)}{" "}
          call · {summary.participants.length} in the call
        </span>
      </div>

      <div className="gcall-incoming-actions">
        <button
          type="button"
          className="gcall-join"
          onClick={() => onJoin(summary)}
        >
          Join
        </button>

        <button
          type="button"
          className="gcall-ignore"
          title="Ignore"
          onClick={() => onDismiss(summary.callId)}
        >
          ✕
        </button>
      </div>
    </div>
  );
}

/**
 * Strip inside a group chat while a call is running there.
 */
export function GroupCallStrip({ summary, onJoin, disabled }) {
  if (!summary) return null;

  const names = summary.participants.map((p) => p.name).slice(0, 3);
  const more = summary.participants.length - names.length;

  return (
    <div className="gcall-strip">
      <span className="gcall-strip-dot" />

      <div className="gcall-strip-text">
        <strong>
          {summary.type === "video" ? "🎥 Video" : "📞 Voice"} call in
          progress
        </strong>
        <span>
          {names.join(", ")}
          {more > 0 ? ` +${more}` : ""}
        </span>
      </div>

      <button
        type="button"
        className="gcall-join"
        disabled={disabled}
        onClick={() => onJoin(summary)}
      >
        Join
      </button>
    </div>
  );
}
