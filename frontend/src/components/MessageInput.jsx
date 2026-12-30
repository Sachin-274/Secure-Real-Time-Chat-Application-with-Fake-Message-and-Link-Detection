import {
  useEffect,
  useRef,
  useState,
} from "react";

import EmojiPicker from "emoji-picker-react";

import api from "../services/api";
import { checkLinks } from "../services/linkCheck";
import LinkWarningDialog from "./LinkWarningDialog";
import useSensitiveGuard from "../services/useSensitiveGuard";
import { hasLink } from "../utils/links";
import { formatDuration, newId } from "../utils/media";
import {
  ACCEPT,
  checkFile,
  formatSize,
  iconFor,
  kindOf,
  makePreview,
} from "../utils/files";

const MAX_RECORD_SECONDS = 300;

function MessageInput({
  onSend,
  onTyping,
  onStopTyping,
  replyTo = null,
  editing = null,
  onCancelContext = () => {},
  onSendVoice = null,
  onOpenScheduler = null,
  offline = false,
  onSendFile = null,
  incomingFiles = null,
  onIncomingHandled = () => {},
}) {
  const [text, setText] = useState("");
  const [showEmojiPicker, setShowEmojiPicker] =
    useState(false);

  const typingTimer = useRef(null);
  const emojiRef = useRef(null);
  const inputRef = useRef(null);

  // ==========================================
  // MODULE 4: WARN ABOUT RISKY LINKS BEFORE SENDING
  // ==========================================

  // private details (PIN, card, bank account...) -> confirm before sending
  const sensitive = useSensitiveGuard();

  const [scan, setScan] = useState(null); // { forText, status, links }
  const [riskDialog, setRiskDialog] = useState(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!hasLink(text) || offline) {
      setScan(null);
      return;
    }

    let cancelled = false;

    const id = setTimeout(async () => {
      try {
        const response = await api.post("/security/scan", { text });
        if (!cancelled) {
          setScan({ ...response.data, forText: text.trim() });
        }
      } catch {
        if (!cancelled) setScan(null);
      }
    }, 600);

    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [text, offline]);

  const riskyScan =
    scan && scan.status !== "safe" && hasLink(text) ? scan : null;

  // ==========================================
  // MODULE 1: VOICE MESSAGES
  // ==========================================

  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [recordError, setRecordError] = useState("");

  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const tickRef = useRef(null);
  const cancelledRef = useRef(false);
  const startedRef = useRef(0);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    clearInterval(tickRef.current);
  };

  const startRecording = async () => {
    setRecordError("");

    if (offline) {
      setRecordError("Voice messages need an internet connection");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setRecordError("Voice messages aren't supported in this browser");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });

      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      const mimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg;codecs=opus",
      ].find((type) => MediaRecorder.isTypeSupported(type));

      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };

      recorder.onstop = () => {
        const length = Math.round(
          (Date.now() - startedRef.current) / 1000
        );

        stopStream();
        setRecording(false);
        setSeconds(0);

        if (cancelledRef.current || chunksRef.current.length === 0) {
          return;
        }

        if (length < 1) {
          setRecordError("Hold on a little longer to record");
          return;
        }

        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });

        onSendVoice?.(blob, length);
      };

      recorderRef.current = recorder;
      startedRef.current = Date.now();
      recorder.start();

      setRecording(true);
      setSeconds(0);

      tickRef.current = setInterval(() => {
        const elapsed = Math.round(
          (Date.now() - startedRef.current) / 1000
        );

        setSeconds(elapsed);

        if (elapsed >= MAX_RECORD_SECONDS) {
          recorderRef.current?.state === "recording" &&
            recorderRef.current.stop();
        }
      }, 250);
    } catch (error) {
      stopStream();
      setRecordError(
        error.name === "NotAllowedError"
          ? "Allow microphone access to record"
          : "Could not start the microphone"
      );
    }
  };

  const finishRecording = () => {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    cancelledRef.current = true;

    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
    } else {
      stopStream();
      setRecording(false);
    }
  };

  // leaving the chat while recording throws the clip away
  useEffect(
    () => () => {
      cancelledRef.current = true;
      if (recorderRef.current?.state === "recording") {
        recorderRef.current.stop();
      }
      stopStream();
    },
    []
  );

  useEffect(() => {
    if (!recordError) return;
    const id = setTimeout(() => setRecordError(""), 4000);
    return () => clearTimeout(id);
  }, [recordError]);

  // ==========================================
  // FILES: attach menu, tray, paste, drag & drop
  // ==========================================

  const [tray, setTray] = useState([]);
  const [showAttach, setShowAttach] = useState(false);
  const [sendingFiles, setSendingFiles] = useState(false);

  const fileInputRef = useRef(null);
  const trayRef = useRef([]);
  trayRef.current = tray;

  const patchItem = (id, changes) =>
    setTray((previous) =>
      previous.map((item) =>
        item.id === id ? { ...item, ...changes } : item
      )
    );

  const dropItem = (id) =>
    setTray((previous) => {
      const gone = previous.find((item) => item.id === id);
      if (gone?.thumb) URL.revokeObjectURL(gone.thumb);
      return previous.filter((item) => item.id !== id);
    });

  const addFiles = (list) => {
    const files = Array.from(list || []);
    if (!files.length) return;

    if (offline) {
      setRecordError("Sending files needs an internet connection");
      return;
    }

    setTray((previous) => {
      const next = [...previous];

      files.forEach((file) => {
        if (next.length >= 10) return;

        const problem = checkFile(file);
        const kind = kindOf(file.name);

        next.push({
          id: newId(),
          file,
          kind,
          thumb:
            kind === "image" && !problem
              ? URL.createObjectURL(file)
              : "",
          problem: !!problem,
          error: problem,
          status: problem ? "failed" : "ready",
          progress: 0,
        });
      });

      return next;
    });

    setShowAttach(false);
    inputRef.current?.focus();
  };

  // files dropped on the chat window
  useEffect(() => {
    if (incomingFiles?.length) {
      addFiles(incomingFiles);
      onIncomingHandled();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingFiles]);

  // free the picture thumbnails when the chat closes
  useEffect(
    () => () =>
      trayRef.current.forEach(
        (item) => item.thumb && URL.revokeObjectURL(item.thumb)
      ),
    []
  );

  const pickFiles = (kind) => {
    if (offline) {
      setRecordError("Sending files needs an internet connection");
      setShowAttach(false);
      return;
    }

    const input = fileInputRef.current;
    if (!input) return;

    input.accept = ACCEPT[kind];
    input.click();
  };

  const handlePaste = (e) => {
    const files = e.clipboardData?.files;

    if (onSendFile && files?.length) {
      e.preventDefault();
      addFiles(files);
    }
  };

  // the text box is the caption of the first file
  const sendTray = async (captionOverride) => {
    if (sendingFiles) return;

    const sendable = trayRef.current.filter((item) => !item.problem);
    if (!sendable.length) return;

    setSendingFiles(true);

    let captionUsed = false;
    const caption = (captionOverride ?? text).trim();

    for (const item of sendable) {
      patchItem(item.id, { status: "uploading", progress: 0, error: "" });

      try {
        const preview =
          item.kind === "image" ? await makePreview(item.file) : "";

        await onSendFile(item.file, {
          caption: captionUsed ? "" : caption,
          preview,
          onProgress: (progress) => patchItem(item.id, { progress }),
        });

        if (!captionUsed) {
          captionUsed = true;
          setText("");
        }

        dropItem(item.id);
      } catch (error) {
        patchItem(item.id, {
          status: "failed",
          error: error.message || "Upload failed",
        });
      }
    }

    setSendingFiles(false);
  };

  // ==========================================
  // EDIT / REPLY CONTEXT
  // ==========================================

  const wasEditing = useRef(false);

  useEffect(() => {
    if (editing) {
      wasEditing.current = true;
      setText(editing.text);
      inputRef.current?.focus();
    } else if (wasEditing.current) {
      // edit finished or cancelled -> empty the box again
      wasEditing.current = false;
      setText("");
    }
  }, [editing]);

  useEffect(() => {
    if (replyTo) {
      inputRef.current?.focus();
    }
  }, [replyTo]);

  // ==========================================
  // CLOSE EMOJI PICKER WHEN CLICKING OUTSIDE
  // ==========================================

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (
        emojiRef.current &&
        !emojiRef.current.contains(event.target)
      ) {
        setShowEmojiPicker(false);
      }

      if (!event.target.closest?.(".attach-wrap")) {
        setShowAttach(false);
      }
    };

    document.addEventListener(
      "mousedown",
      handleOutsideClick
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        handleOutsideClick
      );
    };
  }, []);

  // ==========================================
  // CLOSE WITH ESCAPE
  // ==========================================

  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setShowEmojiPicker(false);
        setShowAttach(false);
        onCancelContext();
      }
    };

    document.addEventListener(
      "keydown",
      handleEscape
    );

    return () => {
      document.removeEventListener(
        "keydown",
        handleEscape
      );
    };
  }, [onCancelContext]);

  // ==========================================
  // TEXT CHANGE
  // ==========================================

  const handleChange = (e) => {
    const value = e.target.value;

    setText(value);

    if (value.trim()) {
      onTyping();

      clearTimeout(
        typingTimer.current
      );

      typingTimer.current = setTimeout(() => {
        onStopTyping();
      }, 1200);
    } else {
      onStopTyping();
    }
  };

  // ==========================================
  // SEND MESSAGE
  // ==========================================

  // really send (after any warning was answered)
  const deliver = async (value) => {
    setRiskDialog(null);
    setText("");
    setScan(null);

    onStopTyping();
    clearTimeout(typingTimer.current);
    setShowEmojiPicker(false);

    const sent = await onSend(value);

    // not sent (limit reached, error...) -> give the text back
    if (sent === false) {
      setText((current) => current || value);
    }
  };

  const handleSubmit = async (e) => {
    e?.preventDefault?.();

    // files waiting in the tray? the text becomes their caption
    if (sensitive.pending) return;

    if (trayRef.current.some((item) => !item.problem)) {
      const caption = text.trim();

      if (caption) {
        const reviewed = await sensitive.review(caption);

        if (reviewed === null) {
          inputRef.current?.focus();
          return;
        }

        sendTray(reviewed);
      } else {
        sendTray();
      }

      return;
    }

    let value = text.trim();

    if (!value || checking) return;

    // private details? ask first - nothing has left the device yet
    const reviewed = await sensitive.review(value);

    if (reviewed === null) {
      inputRef.current?.focus();
      return;
    }

    value = reviewed;

    // Module 5: risky link -> popup BEFORE the message leaves
    if (hasLink(value) && !offline) {
      let result =
        scan && scan.forText === value && scan.status !== undefined
          ? scan
          : null;

      if (!result) {
        setChecking(true);
        result = await checkLinks(value);
        setChecking(false);
      } else if (result.status === "safe") {
        result = null;
      }

      if (result && result.status !== "safe") {
        setRiskDialog({ value, result });
        return;
      }
    }

    await deliver(value);
  };

  // ==========================================
  // EMOJI SELECT
  // ==========================================

  const handleEmojiClick = (emojiData) => {
    const emoji = emojiData.emoji;

    setText((previous) =>
      previous + emoji
    );

    // Close picker after selecting emoji
    setShowEmojiPicker(false);

    // Focus text box again
    setTimeout(() => {
      inputRef.current?.focus();
    }, 0);

    onTyping();
  };

  // ==========================================
  // EMOJI BUTTON
  // ==========================================

  const toggleEmojiPicker = (event) => {
    // Prevent document mousedown from
    // immediately closing the picker
    event.stopPropagation();

    setShowEmojiPicker(
      (previous) => !previous
    );
  };

  // ==========================================
  // ENTER KEY
  // ==========================================

  const handleKeyDown = (e) => {
    if (
      e.key === "Enter" &&
      !e.shiftKey
    ) {
      e.preventDefault();

      handleSubmit(e);
    }
  };

  return (
    <div
      className="message-input-container"
      ref={emojiRef}
    >
      {/* EMOJI PICKER */}

      {showEmojiPicker && (
        <div
          className="emoji-picker-container"
          onMouseDown={(e) =>
            e.stopPropagation()
          }
        >
          <EmojiPicker
            onEmojiClick={
              handleEmojiClick
            }
            width={320}
            height={420}
            searchDisabled={false}
            skinTonesDisabled={false}
            previewConfig={{
              showPreview: true,
            }}
            lazyLoadEmojis={true}
          />
        </div>
      )}

      {/* PRIVATE INFORMATION POPUP */}

      {sensitive.dialog}

      {/* RISKY LINK POPUP (Module 5) */}

      {riskDialog && (
        <LinkWarningDialog
          mode="send"
          status={riskDialog.result.status}
          links={riskDialog.result.links}
          onCancel={() => {
            setRiskDialog(null);
            inputRef.current?.focus();
          }}
          onConfirm={() => deliver(riskDialog.value)}
        />
      )}

      {/* LINK WARNING */}

      {riskyScan && (
        <div className={`compose-warning ${riskyScan.status}`}>
          <span>{riskyScan.status === "blocked" ? "⛔" : "⚠️"}</span>

          <div>
            <strong>
              {riskyScan.status === "blocked"
                ? "This link looks dangerous"
                : "This link looks suspicious"}
            </strong>

            <span>
              {riskyScan.links[0]?.reasons?.[0]}
              {riskyScan.links.length > 1 &&
                ` (+${riskyScan.links.length - 1} more link${
                  riskyScan.links.length > 2 ? "s" : ""
                })`}
            </span>
          </div>
        </div>
      )}

      {recordError && (
        <div className="compose-warning suspicious">
          <span>🎤</span>
          <div>
            <span>{recordError}</span>
          </div>
        </div>
      )}

      {/* REPLY / EDIT BANNER */}

      {(replyTo || editing) && (
        <div className="context-banner">
          <div className="context-text">
            <strong>
              {editing
                ? "✎ Editing message"
                : `↩ Replying to ${replyTo.sender?.name || ""}`}
            </strong>

            <span>
              {(editing || replyTo).text}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              onCancelContext();
            }}
            title="Cancel"
          >
            ✕
          </button>
        </div>
      )}

      {/* FILE TRAY */}

      {tray.length > 0 && (
        <div className="file-tray">
          {tray.map((item) => (
            <div
              key={item.id}
              className={`file-chip ${item.status}`}
              title={item.error || item.file.name}
            >
              <div className="file-chip-thumb">
                {item.thumb ? (
                  <img src={item.thumb} alt="" />
                ) : (
                  <span>{iconFor(item.file.name, item.kind)}</span>
                )}
              </div>

              <div className="file-chip-info">
                <strong>{item.file.name}</strong>

                <small>
                  {item.error
                    ? item.error
                    : item.status === "uploading"
                    ? `Uploading ${Math.round(item.progress * 100)}%`
                    : formatSize(item.file.size)}
                </small>

                {item.status === "uploading" && (
                  <div className="file-progress">
                    <span
                      style={{ width: `${item.progress * 100}%` }}
                    />
                  </div>
                )}
              </div>

              {item.status !== "uploading" && (
                <button
                  type="button"
                  className="file-chip-x"
                  title="Remove"
                  onClick={() => dropItem(item.id)}
                >
                  ✕
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* INPUT */}

      {recording ? (
        <div className="message-input recording-bar">
          <button
            type="button"
            className="input-icon-btn"
            onClick={cancelRecording}
            title="Discard recording"
          >
            🗑
          </button>

          <span className="rec-dot" />

          <span className="rec-time">{formatDuration(seconds)}</span>

          <span className="rec-hint">Recording… tap ➤ to send</span>

          <button
            type="button"
            className="send-btn"
            onClick={finishRecording}
            title="Send voice message"
          >
            ➤
          </button>
        </div>
      ) : (
        <form
          className="message-input"
          onSubmit={handleSubmit}
        >
          {/* EMOJI */}

          <button
            type="button"
            className="input-icon-btn emoji-button"
            onClick={toggleEmojiPicker}
            title="Emoji"
          >
            😊
          </button>

          {/* ATTACH */}

          {onSendFile && !editing && (
            <div className="attach-wrap">
              <button
                type="button"
                className="input-icon-btn"
                title="Attach a file"
                aria-label="Attach a file"
                onClick={() => setShowAttach((open) => !open)}
              >
                📎
              </button>

              {showAttach && (
                <div className="attach-menu">
                  <button type="button" onClick={() => pickFiles("image")}>
                    <span className="attach-ico photo">🖼️</span>
                    Photo
                  </button>

                  <button type="button" onClick={() => pickFiles("file")}>
                    <span className="attach-ico doc">📄</span>
                    Document
                  </button>

                  <button type="button" onClick={() => pickFiles("video")}>
                    <span className="attach-ico video">🎬</span>
                    Video
                  </button>

                  <button type="button" onClick={() => pickFiles("audio")}>
                    <span className="attach-ico audio">🎵</span>
                    Audio
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
          )}

          {/* SCHEDULE */}

          {onOpenScheduler && !editing && (
            <button
              type="button"
              className="input-icon-btn"
              title="Schedule a message, birthday wish or meeting"
              onClick={onOpenScheduler}
            >
              📅
            </button>
          )}

          {/* TEXT */}

          <input
            ref={inputRef}
            type="text"
            placeholder={
              editing
                ? "Edit your message..."
                : tray.length > 0
                ? "Add a caption (optional)..."
                : offline
                ? "Offline - your message will be saved..."
                : "Type a message..."
            }
            value={text}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
          />

          {/* VOICE */}

          {onSendVoice && !text.trim() && !editing && tray.length === 0 ? (
            <button
              type="button"
              className="input-icon-btn voice-btn"
              title="Record a voice message"
              onClick={startRecording}
            >
              🎤
            </button>
          ) : (
            <button
              type="submit"
              className="send-btn"
              title="Send message"
            >
              ➤
            </button>
          )}
        </form>
      )}
    </div>
  );
}

export default MessageInput;