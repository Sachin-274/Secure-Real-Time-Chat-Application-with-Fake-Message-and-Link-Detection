import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";

import api from "../services/api";
import { errMsg } from "../utils/format";
import { mediaUrl } from "../utils/media";
import { formatSize, iconFor } from "../utils/files";

// ask the server for a short-lived link to the file
const fetchLink = async (messageId, mode) => {
  const response = await api.post(`/messages/${messageId}/file/access`, {
    mode,
  });
  return response.data;
};

// start the browser's normal download
const saveFromLink = (link) => {
  const a = document.createElement("a");
  a.href = mediaUrl(link.url);
  a.download = link.name || "";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
};

// view link for pictures / video / audio, refreshed once if it expires
function useViewLink(messageId, enabled) {
  const [link, setLink] = useState(null);
  const [failed, setFailed] = useState("");

  const load = useCallback(async () => {
    try {
      setFailed("");
      setLink(await fetchLink(messageId, "view"));
    } catch (error) {
      setFailed(errMsg(error, "Could not open the file"));
    }
  }, [messageId]);

  useEffect(() => {
    if (enabled) load();
  }, [enabled, load]);

  return { link, failed, reload: load };
}

function Lightbox({ src, name, onClose, onSave }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="lightbox" onClick={onClose}>
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <span>{name}</span>

        <button type="button" onClick={onSave} title="Download">
          ⬇
        </button>

        <button type="button" onClick={onClose} title="Close">
          ✕
        </button>
      </div>

      <img
        src={src}
        alt={name}
        onClick={(e) => e.stopPropagation()}
      />
    </div>,
    document.body
  );
}

// ---------- pictures: blurred until downloaded ----------

function ImageAttachment({ message, clear, onOpened }) {
  const att = message.attachment;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(false);

  const { link, failed, reload } = useViewLink(message._id, clear);

  const download = async () => {
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      const result = await fetchLink(message._id, "download");
      saveFromLink(result);
      onOpened(); // the picture is clear from now on
    } catch (err) {
      setError(errMsg(err, "Download failed"));
    } finally {
      setBusy(false);
    }
  };

  // ----- clear picture -----
  if (clear) {
    return (
      <div className="att-image clear">
        {link ? (
          <img
            src={mediaUrl(link.url)}
            alt={att.originalName}
            loading="lazy"
            onClick={() => setZoom(true)}
            onError={reload}
          />
        ) : (
          <div className="att-image-wait">
            {failed || "Loading picture…"}
          </div>
        )}

        <button
          type="button"
          className="att-save"
          title="Download again"
          onClick={download}
          disabled={busy}
        >
          ⬇
        </button>

        {zoom && link && (
          <Lightbox
            src={mediaUrl(link.url)}
            name={att.originalName}
            onClose={() => setZoom(false)}
            onSave={download}
          />
        )}
      </div>
    );
  }

  // ----- blurred picture -----
  return (
    <div className="att-image blurred">
      {att.preview ? (
        <img src={att.preview} alt="Hidden picture" draggable={false} />
      ) : (
        <div className="att-image-fallback" />
      )}

      <button
        type="button"
        className="att-reveal"
        onClick={download}
        disabled={busy}
      >
        <span>{busy ? "…" : "⬇"}</span>

        <strong>{busy ? "Downloading" : "Download to view"}</strong>

        <small>{formatSize(att.size)}</small>
      </button>

      {error && <div className="att-error">{error}</div>}
    </div>
  );
}

// ---------- video / audio: play on demand ----------

function MediaAttachment({ message }) {
  const att = message.attachment;

  const [wanted, setWanted] = useState(false);
  const [busy, setBusy] = useState(false);

  const { link, failed } = useViewLink(message._id, wanted);

  const download = async () => {
    setBusy(true);

    try {
      saveFromLink(await fetchLink(message._id, "download"));
    } catch {
      /* the card stays as it is */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="att-card media">
      <div className="att-card-row">
        <span className="att-icon">{iconFor(att.originalName, att.kind)}</span>

        <div className="att-info">
          <strong title={att.originalName}>{att.originalName}</strong>
          <small>{formatSize(att.size)}</small>
        </div>

        <button
          type="button"
          className="att-btn"
          onClick={download}
          disabled={busy}
          title="Download"
        >
          ⬇
        </button>
      </div>

      {!wanted && (
        <button
          type="button"
          className="att-play"
          onClick={() => setWanted(true)}
        >
          ▶ Play
        </button>
      )}

      {wanted && !link && (
        <div className="att-image-wait">{failed || "Loading…"}</div>
      )}

      {link &&
        (att.kind === "video" ? (
          <video
            controls
            autoPlay
            preload="metadata"
            src={mediaUrl(link.url)}
          />
        ) : (
          <audio
            controls
            autoPlay
            preload="metadata"
            src={mediaUrl(link.url)}
          />
        ))}
    </div>
  );
}

// ---------- documents and other files ----------

function DocumentAttachment({ message }) {
  const att = message.attachment;

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const download = async () => {
    setBusy(true);
    setError("");

    try {
      saveFromLink(await fetchLink(message._id, "download"));
    } catch (err) {
      setError(errMsg(err, "Download failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="att-card">
      <div className="att-card-row">
        <span className="att-icon">{iconFor(att.originalName, att.kind)}</span>

        <div className="att-info">
          <strong title={att.originalName}>{att.originalName}</strong>
          <small>
            {formatSize(att.size)} ·{" "}
            {att.originalName.split(".").pop().toUpperCase()}
          </small>
        </div>

        <button
          type="button"
          className="att-btn"
          onClick={download}
          disabled={busy}
          title="Download"
        >
          {busy ? "…" : "⬇"}
        </button>
      </div>

      {error && <div className="att-error">{error}</div>}
    </div>
  );
}

/**
 * The file part of a message.
 * Pictures from other people stay blurred until you download them.
 */
function FileMessage({ message, isMine, currentUserId }) {
  const att = message.attachment;

  const [opened, setOpened] = useState(false);

  if (!att) return null;

  const downloaded =
    opened ||
    !!att.unlocked ||
    (att.downloadedBy || []).some(
      (u) => String(u?._id || u) === String(currentUserId)
    );

  if (att.kind === "image") {
    return (
      <ImageAttachment
        message={message}
        clear={isMine || downloaded}
        onOpened={() => setOpened(true)}
      />
    );
  }

  if (att.kind === "video" || att.kind === "audio") {
    return <MediaAttachment message={message} />;
  }

  return <DocumentAttachment message={message} />;
}

export default FileMessage;
