import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import api from "../services/api";
import socket from "../services/socket";

import Message from "./Message";
import MessageInput from "./MessageInput";
import AvatarFill from "./AvatarFill";
import GroupAvatarFill from "./GroupAvatarFill";
import SchedulerModal from "./SchedulerModal";
import SharedFilesPanel from "./SharedFilesPanel";
import { GroupCallStrip } from "./GroupCallBanner";

import {
  dayLabel,
  errMsg,
  sameDay,
  shortDate,
} from "../utils/format";

import { newId } from "../utils/media";

const idOf = (value) => String(value?._id || value || "");

/**
 * One window for both kinds of chat.
 *   mode="user"  -> target is the other person
 *   mode="group" -> target is the group (already shaped for me)
 * The parent gives this component a `key`, so switching chats remounts it.
 */
function ChatWindow({
  mode,
  target,
  currentUser,
  onOpenInfo,
  onGroupRead,
  onCall,
  outbox,
  onGroupCall,
  onJoinGroupCall,
  groupCallSummary = null,
  callBusy = false,
  inThisCall = false,
  onBack,
}) {
  const isGroup = mode === "group";
  const meId = String(currentUser.id);

  const [messages, setMessages] = useState([]);
  const [typers, setTypers] = useState({}); // id -> display name
  const [replyTo, setReplyTo] = useState(null);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState("");

  // group history vault
  const [hiddenCount, setHiddenCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [historyPending, setHistoryPending] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // in-chat search
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  // DM presence (kept live from socket events)
  const [presence, setPresence] = useState({
    isOnline: !isGroup && !!target?.isOnline,
    lastSeen: !isGroup ? target?.lastSeen : null,
  });

  // scheduler + full-screen message section
  const [schedulerOpen, setSchedulerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // shared files panel, drag & drop, "jump to latest"
  const [filesOpen, setFilesOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dropped, setDropped] = useState(null);
  const [newBelow, setNewBelow] = useState(0);
  const [awayFromBottom, setAwayFromBottom] = useState(false);

  const windowRef = useRef(null);
  const scrollRef = useRef(null);
  const endRef = useRef(null);
  const typingTimers = useRef({});
  const nearBottom = useRef(true);
  const dragDepth = useRef(0);

  const targetId = target?._id;

  // force = my own message / first load. Otherwise stay put if the reader
  // has scrolled up, and just count what arrived below.
  const scrollToBottom = useCallback((force = false) => {
    if (!force && !nearBottom.current) {
      setNewBelow((count) => count + 1);
      return;
    }

    setNewBelow(0);

    setTimeout(() => {
      endRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 50);
  }, []);

  const onScroll = (event) => {
    const box = event.currentTarget;
    const near =
      box.scrollHeight - box.scrollTop - box.clientHeight < 140;

    nearBottom.current = near;
    setAwayFromBottom(!near);

    if (near) setNewBelow(0);
  };

  const flash = useCallback((text) => {
    setNotice(text);
    setTimeout(() => setNotice(""), 3500);
  }, []);

  // add or replace one message (used by REST responses and socket events)
  const upsert = useCallback((message) => {
    setMessages((previous) => {
      const index = previous.findIndex(
        (item) => item._id === message._id
      );

      if (index === -1) return [...previous, message];

      const copy = [...previous];
      copy[index] = { ...copy[index], ...message };
      return copy;
    });
  }, []);

  // ---------------- full-screen message section ----------------

  useEffect(() => {
    const element = windowRef.current;

    const onChange = () =>
      setIsFullscreen(
        !!element && document.fullscreenElement === element
      );

    document.addEventListener("fullscreenchange", onChange);

    return () => {
      document.removeEventListener("fullscreenchange", onChange);

      // switching chats while full screen: leave it
      if (element && document.fullscreenElement === element) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [target]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      windowRef.current?.requestFullscreen?.().catch(() => {
        flash("Full screen isn't available in this browser");
      });
    }
  };

  // ---------------- load ----------------

  const loadMessages = useCallback(async () => {
    if (!targetId) return;

    try {
      if (isGroup) {
        const response = await api.get(
          `/messages/group/${targetId}`
        );

        const data = response.data;

        setMessages(data.messages);
        setHasMore(data.hasMore);
        setHiddenCount(data.hiddenCount);
        setHistoryPending(data.historyPending);

        onGroupRead?.(targetId);
      } else {
        const response = await api.get(`/messages/${targetId}`);

        setMessages(response.data);

        // opening the chat = reading it
        api.put(`/messages/read-all/${targetId}`).catch(() => {});
      }

      scrollToBottom(true);
    } catch (error) {
      console.error("Load messages error:", error);
    }
  }, [targetId, isGroup, onGroupRead, scrollToBottom]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  const loadEarlier = async () => {
    if (!messages.length || loadingMore) return;

    const box = scrollRef.current;
    const previousHeight = box ? box.scrollHeight : 0;

    setLoadingMore(true);

    try {
      const response = await api.get(
        `/messages/group/${targetId}`,
        { params: { before: messages[0].createdAt } }
      );

      setMessages((previous) => [
        ...response.data.messages,
        ...previous,
      ]);

      setHasMore(response.data.hasMore);

      // keep the reader where they were
      requestAnimationFrame(() => {
        if (box) {
          box.scrollTop = box.scrollHeight - previousHeight;
        }
      });
    } catch (error) {
      flash(errMsg(error));
    } finally {
      setLoadingMore(false);
    }
  };

  // ---------------- realtime ----------------

  useEffect(() => {
    const showTyper = (id, name) => {
      setTypers((previous) => ({ ...previous, [id]: name }));

      clearTimeout(typingTimers.current[id]);

      // safety net if "stopTyping" never arrives
      typingTimers.current[id] = setTimeout(() => {
        setTypers((previous) => {
          const copy = { ...previous };
          delete copy[id];
          return copy;
        });
      }, 4000);
    };

    const hideTyper = (id) => {
      clearTimeout(typingTimers.current[id]);

      setTypers((previous) => {
        const copy = { ...previous };
        delete copy[id];
        return copy;
      });
    };

    // direct messages
    const onNewMessage = (message) => {
      if (isGroup) return;

      const sender = idOf(message.sender);
      const receiver = idOf(message.receiver);

      const inThisChat =
        (sender === String(targetId) && receiver === meId) ||
        (sender === meId && receiver === String(targetId));

      if (!inThisChat) return;

      upsert(message);
      scrollToBottom();

      if (sender === String(targetId) && !message.isRead) {
        api.put(`/messages/read/${message._id}`).catch(() => {});
      }
    };

    // group messages
    const onGroupMessage = (message) => {
      if (!isGroup || idOf(message.group) !== String(targetId)) {
        return;
      }

      upsert(message);
      scrollToBottom();

      if (idOf(message.sender) !== meId) {
        onGroupRead?.(targetId);
      }
    };

    // edits, deletes, reactions
    const onMessageUpdated = (message) => {
      setMessages((previous) =>
        previous.map((item) =>
          item._id === message._id ? { ...item, ...message } : item
        )
      );
    };

    const onMessageRead = ({ messageId }) => {
      setMessages((previous) =>
        previous.map((item) =>
          item._id === messageId
            ? { ...item, isRead: true, isDelivered: true }
            : item
        )
      );
    };

    const onConversationRead = ({ by }) => {
      if (isGroup || String(by) !== String(targetId)) return;

      setMessages((previous) =>
        previous.map((item) =>
          idOf(item.sender) === meId
            ? { ...item, isRead: true, isDelivered: true }
            : item
        )
      );
    };

    const onTyping = ({ senderId, senderName, groupId }) => {
      if (isGroup) {
        if (String(groupId) === String(targetId)) {
          showTyper(senderId, senderName);
        }
      } else if (String(senderId) === String(targetId)) {
        showTyper(senderId, "typing");
      }
    };

    const onStopTyping = ({ senderId }) => hideTyper(senderId);

    // an admin changed what I may read -> reload the conversation
    const onHistoryUpdated = ({ groupId }) => {
      if (isGroup && String(groupId) === String(targetId)) {
        loadMessages();
      }
    };

    const onUserStatus = ({ userId, isOnline, lastSeen }) => {
      if (!isGroup && String(userId) === String(targetId)) {
        setPresence({ isOnline, lastSeen });
      }
    };

    // Module 4: catch up on whatever arrived while this device was offline
    const onReconnect = () => loadMessages();

    // a queued message was just delivered -> show the real one
    const onOutboxSent = (event) => {
      const { item, message } = event.detail || {};

      if (!item || !message) return;

      if (
        String(item.targetId) === String(targetId) &&
        (item.kind === "group") === isGroup
      ) {
        upsert(message);
        scrollToBottom(true);
      }
    };

    socket.on("connect", onReconnect);
    window.addEventListener("outbox:sent", onOutboxSent);

    socket.on("newMessage", onNewMessage);
    socket.on("groupMessage", onGroupMessage);
    socket.on("messageUpdated", onMessageUpdated);
    socket.on("messageRead", onMessageRead);
    socket.on("conversationRead", onConversationRead);
    socket.on("typing", onTyping);
    socket.on("stopTyping", onStopTyping);
    socket.on("historyUpdated", onHistoryUpdated);
    socket.on("userStatus", onUserStatus);

    const timers = typingTimers.current;

    return () => {
      socket.off("connect", onReconnect);
      window.removeEventListener("outbox:sent", onOutboxSent);

      socket.off("newMessage", onNewMessage);
      socket.off("groupMessage", onGroupMessage);
      socket.off("messageUpdated", onMessageUpdated);
      socket.off("messageRead", onMessageRead);
      socket.off("conversationRead", onConversationRead);
      socket.off("typing", onTyping);
      socket.off("stopTyping", onStopTyping);
      socket.off("historyUpdated", onHistoryUpdated);
      socket.off("userStatus", onUserStatus);

      Object.values(timers).forEach(clearTimeout);
    };
  }, [
    isGroup,
    targetId,
    meId,
    upsert,
    scrollToBottom,
    onGroupRead,
    loadMessages,
  ]);

  // ---------------- actions ----------------

  const cancelContext = useCallback(() => {
    setReplyTo(null);
    setEditing(null);
  }, []);

  // put a message in the offline queue (Module 4)
  const queueOffline = (text, clientId) => {
    const result = outbox.enqueue({
      clientId,
      kind: isGroup ? "group" : "user",
      targetId: String(targetId),
      targetName: target.name,
      text,
      replyTo: replyTo?._id || null,
    });

    if (!result.ok) {
      flash(`📴 ${result.reason}`);
      return false;
    }

    setReplyTo(null);
    scrollToBottom(true);

    flash(
      `📴 No internet - message saved and will be sent automatically (${
        outbox.limit - outbox.used - 1
      } offline message${
        outbox.limit - outbox.used - 1 === 1 ? "" : "s"
      } left today)`
    );

    return true;
  };

  // returns false when the text should stay in the box
  const sendMessage = async (text) => {
    if (!text.trim()) return true;

    // editing needs a connection
    if (editing) {
      if (!outbox.online) {
        flash("📴 You need internet to edit a message");
        return false;
      }

      try {
        const response = await api.put(
          `/messages/edit/${editing._id}`,
          { text }
        );

        upsert(response.data);
        setEditing(null);
        return true;
      } catch (error) {
        if (!error.response) outbox.reportNetworkError();
        flash(errMsg(error, "Could not edit the message"));
        return false;
      }
    }

    // one id per message: if a request is repeated the server keeps just one copy
    const clientId = newId();

    if (!outbox.online) {
      return queueOffline(text, clientId);
    }

    try {
      const response = isGroup
        ? await api.post(`/messages/group/${targetId}`, {
            text,
            replyTo: replyTo?._id,
            clientId,
          })
        : await api.post("/messages", {
            receiver: targetId,
            text,
            replyTo: replyTo?._id,
            clientId,
          });

      upsert(response.data);
      setReplyTo(null);
      scrollToBottom(true);

      if (response.data.securityStatus === "blocked") {
        flash("⛔ Your message contains a dangerous link - the receiver was warned");
      } else if (response.data.securityStatus === "suspicious") {
        flash("⚠️ Your message contains a suspicious link - the receiver was warned");
      }

      return true;
    } catch (error) {
      // the request never reached the server -> same as being offline
      if (!error.response) {
        outbox.reportNetworkError();
        return queueOffline(text, clientId);
      }

      flash(errMsg(error, "Message failed to send"));
      return false;
    }
  };

  // Module 1: voice message upload
  const sendVoice = async (blob, duration) => {
    if (!outbox.online) {
      flash("📴 Voice messages need an internet connection");
      return;
    }

    try {
      const data = new FormData();
      const ext = blob.type.includes("mp4")
        ? "m4a"
        : blob.type.includes("ogg")
        ? "ogg"
        : "webm";

      data.append("audio", blob, `voice.${ext}`);
      data.append("duration", String(duration));

      if (isGroup) {
        data.append("groupId", targetId);
      } else {
        data.append("receiver", targetId);
      }

      const response = await api.post("/messages/voice", data);

      upsert(response.data);
      scrollToBottom(true);
    } catch (error) {
      flash(errMsg(error, "Voice message failed to send"));
    }
  };

  // Module 2: send a picture / document / video / audio file.
  // Throws when it fails so the tray can show the reason and offer a retry.
  const sendFile = async (file, { caption, preview, onProgress }) => {
    if (!outbox.online) {
      throw new Error("Sending files needs an internet connection");
    }

    const data = new FormData();

    data.append("file", file, file.name);
    if (caption) data.append("caption", caption);
    if (preview) data.append("preview", preview);
    if (replyTo?._id) data.append("replyTo", replyTo._id);

    if (isGroup) {
      data.append("groupId", targetId);
    } else {
      data.append("receiver", targetId);
    }

    try {
      const response = await api.post("/messages/file", data, {
        onUploadProgress: (event) => {
          if (event.total) onProgress?.(event.loaded / event.total);
        },
      });

      upsert(response.data);
      setReplyTo(null);
      scrollToBottom(true);
    } catch (error) {
      throw new Error(errMsg(error, "File could not be sent"));
    }
  };

  // ---------------- drag & drop ----------------

  const hasFiles = (event) =>
    Array.from(event.dataTransfer?.types || []).includes("Files");

  const onDragEnter = (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event) => {
    if (hasFiles(event)) event.preventDefault();
  };

  const onDragLeave = (event) => {
    if (!hasFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);

    if (canPostNow) setDropped(Array.from(event.dataTransfer.files));
  };

  const reactTo = async (message, emoji) => {
    try {
      const response = await api.post(
        `/messages/react/${message._id}`,
        { emoji }
      );

      upsert(response.data);
    } catch (error) {
      flash(errMsg(error));
    }
  };

  const deleteMessage = async (message) => {
    if (!window.confirm("Delete this message for everyone?")) {
      return;
    }

    try {
      const response = await api.delete(
        `/messages/${message._id}`
      );

      upsert(response.data);
    } catch (error) {
      flash(errMsg(error));
    }
  };

  const requestHistory = async () => {
    try {
      const response = await api.post(
        `/groups/${targetId}/history-request`
      );

      setHistoryPending(true);
      flash(response.data.message);
    } catch (error) {
      flash(errMsg(error));
    }
  };

  const startTyping = () => {
    if (!targetId) return;

    socket.emit(
      "typing",
      isGroup ? { groupId: targetId } : { receiverId: targetId }
    );
  };

  const stopTyping = () => {
    if (!targetId) return;

    socket.emit(
      "stopTyping",
      isGroup ? { groupId: targetId } : { receiverId: targetId }
    );
  };

  const openScheduler = () => {
    if (!outbox.online) {
      flash("📴 Scheduling needs an internet connection");
      return;
    }

    setSchedulerOpen(true);
  };

  const canPostNow =
    !!target &&
    (!isGroup || !target.onlyAdminsCanPost || target.myRole === "admin");

  // ---------------- empty state ----------------

  if (!target) {
    return (
      <div className="empty-chat">
        <div className="empty-chat-content">
          <div className="empty-chat-icon">💬</div>

          <h2>Welcome to ChatApp</h2>

          <p>
            Select a conversation — or a group — from the left to
            start chatting.
          </p>
        </div>
      </div>
    );
  }

  // ---------------- derived view data ----------------

  const isAdmin = isGroup && target.myRole === "admin";

  const canPost =
    !isGroup || !target.onlyAdminsCanPost || isAdmin;

  const visibleMessages = query.trim()
    ? messages.filter(
        (m) =>
          m.messageType !== "system" &&
          !m.isDeleted &&
          `${m.text || ""} ${m.attachment?.originalName || ""}`
            .toLowerCase()
            .includes(query.toLowerCase())
      )
    : messages;

  const typerNames = Object.values(typers);

  // Module 4: my messages for this chat that are waiting for internet
  const waiting = outbox.queue.filter(
    (item) =>
      String(item.targetId) === String(targetId) &&
      (item.kind === "group") === isGroup
  );

  const typingLine = isGroup
    ? typerNames.length === 1
      ? `${typerNames[0]} is typing…`
      : typerNames.length > 1
      ? `${typerNames.length} people are typing…`
      : ""
    : typerNames.length
    ? "typing..."
    : "";

  const subtitle = isGroup
    ? typingLine ||
      `${target.memberCount} member${
        target.memberCount === 1 ? "" : "s"
      }${target.onlyAdminsCanPost ? " · 📢 announcements" : ""}`
    : typingLine ||
      (presence.isOnline
        ? "Online"
        : presence.lastSeen
        ? `Last seen ${new Date(
            presence.lastSeen
          ).toLocaleString()}`
        : "Offline");

  // where the member joined, if they were given earlier chat
  const joinedAt = isGroup ? target.me?.joinedAt : null;
  const sharedEarlier =
    isGroup &&
    target.me &&
    new Date(target.me.historyFrom) < new Date(target.me.joinedAt);

  let joinMarkerShown = false;

  return (
    <div
      className={`chat-window ${isFullscreen ? "is-fullscreen" : ""}`}
      ref={windowRef}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {dragging && (
        <div className="drop-overlay">
          <div>
            <span>📎</span>
            <strong>
              {canPostNow ? "Drop to send" : "You can't send files here"}
            </strong>
          </div>
        </div>
      )}

      {/* HEADER */}
      <header className="chat-header">
        {onBack && (
          <button
            type="button"
            className="back-btn"
            onClick={onBack}
            aria-label="Back to chats"
          >
            ‹
          </button>
        )}

        {isGroup ? (
          <div
            className="chat-user-avatar group-avatar"
            style={{ background: target.color }}
          >
            <GroupAvatarFill group={target} />
          </div>
        ) : (
          <div className="chat-user-avatar">
            <AvatarFill user={target} />

            {presence.isOnline && (
              <span className="header-online-dot" />
            )}
          </div>
        )}

        <div
          className={`chat-user-details ${
            isGroup ? "clickable" : ""
          }`}
          onClick={isGroup ? onOpenInfo : undefined}
        >
          <h2>{target.name}</h2>

          <p className={typingLine ? "typing-text" : ""}>
            {subtitle}
          </p>
        </div>

        <div className="chat-header-actions">
          {!isGroup && onCall && (
            <>
              <button
                title="Voice call"
                onClick={() => onCall(target, "voice")}
              >
                📞
              </button>

              <button
                title="Video call"
                onClick={() => onCall(target, "video")}
              >
                🎥
              </button>
            </>
          )}

          {isGroup && onGroupCall && (
            <>
              <button
                title="Group voice call"
                disabled={callBusy}
                onClick={() => onGroupCall(target, "voice")}
              >
                📞
              </button>

              <button
                title="Group video call"
                disabled={callBusy}
                onClick={() => onGroupCall(target, "video")}
              >
                🎥
              </button>
            </>
          )}

          <button
            title="Shared files"
            className={filesOpen ? "on" : ""}
            onClick={() => setFilesOpen((open) => !open)}
          >
            📁
          </button>

          <button
            title="Schedule message / birthday / meeting"
            onClick={openScheduler}
          >
            📅
          </button>

          <button
            title={isFullscreen ? "Exit full screen" : "Full screen"}
            onClick={toggleFullscreen}
          >
            {isFullscreen ? "⤡" : "⛶"}
          </button>

          <button
            title="Search in chat"
            onClick={() => {
              setSearchOpen((open) => !open);
              setQuery("");
            }}
          >
            🔍
          </button>

          {isGroup && (
            <button title="Group info" onClick={onOpenInfo}>
              ⓘ
              {isAdmin && target.pendingHistoryCount > 0 && (
                <span className="dot-badge" />
              )}
            </button>
          )}
        </div>
      </header>

      {searchOpen && (
        <div className="chat-search-bar">
          <input
            autoFocus
            placeholder="Search in this conversation..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />

          <span>
            {query.trim()
              ? `${visibleMessages.length} found`
              : ""}
          </span>

          <button
            onClick={() => {
              setSearchOpen(false);
              setQuery("");
            }}
          >
            ✕
          </button>
        </div>
      )}

      {isGroup && groupCallSummary && !inThisCall && (
        <GroupCallStrip
          summary={groupCallSummary}
          onJoin={onJoinGroupCall}
          disabled={callBusy}
        />
      )}

      {notice && <div className="inline-notice">{notice}</div>}

      {/* MESSAGES */}
      <div className="messages" ref={scrollRef} onScroll={onScroll}>
        {/* HISTORY VAULT */}
        {isGroup && hiddenCount > 0 && (
          <div className="history-vault">
            <div className="vault-icon">🔒</div>

            <div className="vault-text">
              <strong>
                {hiddenCount} earlier message
                {hiddenCount === 1 ? " is" : "s are"} hidden
              </strong>

              <span>
                You can read this chat from{" "}
                {shortDate(target.me.historyFrom)}. A group admin
                can share the earlier conversation with you.
              </span>
            </div>

            <button
              className="btn primary small"
              onClick={requestHistory}
              disabled={historyPending}
            >
              {historyPending ? "⏳ Requested" : "Request access"}
            </button>
          </div>
        )}

        {isGroup && hasMore && (
          <button
            className="load-earlier"
            onClick={loadEarlier}
            disabled={loadingMore}
          >
            {loadingMore ? "Loading..." : "↑ Load earlier messages"}
          </button>
        )}

        {visibleMessages.length === 0 && (
          <div className="no-messages">
            {query.trim()
              ? "No messages match your search"
              : isGroup
              ? "No messages yet — say hello 👋"
              : "Say hi 👋"}
          </div>
        )}

        {visibleMessages.map((message, index) => {
          const previous = visibleMessages[index - 1];

          const newDay =
            !previous ||
            !sameDay(
              new Date(previous.createdAt),
              new Date(message.createdAt)
            );

          // "you joined here" marker when earlier chat was shared
          const showJoin =
            !query.trim() &&
            sharedEarlier &&
            !joinMarkerShown &&
            new Date(message.createdAt) >= new Date(joinedAt);

          if (showJoin) joinMarkerShown = true;

          return (
            <div key={message._id}>
              {newDay && (
                <div className="date-divider">
                  <span>{dayLabel(message.createdAt)}</span>
                </div>
              )}

              {showJoin && (
                <div className="join-marker">
                  <span>
                    📖 You joined here — the messages above were
                    shared with you
                  </span>
                </div>
              )}

              <Message
                message={message}
                currentUser={currentUser}
                isGroup={isGroup}
                isAdmin={isAdmin}
                highlight={!!query.trim()}
                onReply={setReplyTo}
                onEdit={(m) => {
                  setReplyTo(null);
                  setEditing(m);
                }}
                onDelete={deleteMessage}
                onReact={reactTo}
              />
            </div>
          );
        })}

        {typingLine && (
          <div className="typing-row">
            <div className="typing-bubble">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}

        {waiting.map((item) => (
          <div key={item.clientId} className="message-row mine pending">
            <div className="message-bubble">
              <div className="message-text">{item.text}</div>

              <div className="message-meta">
                <span>🕓 Waiting for internet</span>

                <button
                  type="button"
                  className="pending-cancel"
                  title="Don't send"
                  onClick={() => outbox.cancel(item.clientId)}
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        ))}

        <div ref={endRef} />
      </div>

      {awayFromBottom && (
        <button
          type="button"
          className="jump-latest"
          onClick={() => scrollToBottom(true)}
          aria-label="Jump to the latest message"
        >
          ↓{newBelow > 0 && <span>{newBelow}</span>}
        </button>
      )}

      {/* OFFLINE STATUS (Module 4) */}
      {!outbox.online && (
        <div
          className={`offline-banner ${
            outbox.remaining === 0 ? "full" : ""
          }`}
        >
          <strong>📴 You're offline</strong>

          <span>
            {outbox.remaining > 0
              ? `Messages are saved and sent when you're back online · ${outbox.remaining} of ${outbox.limit} offline messages left today`
              : `Offline limit reached (${outbox.limit} per day) - reconnect to keep chatting`}
          </span>
        </div>
      )}

      {outbox.online && waiting.length > 0 && (
        <div className="offline-banner sending">
          <strong>🔄 Sending your saved messages…</strong>
        </div>
      )}

      {/* INPUT */}
      {canPost ? (
        <MessageInput
          onSend={sendMessage}
          onTyping={startTyping}
          onStopTyping={stopTyping}
          replyTo={replyTo}
          editing={editing}
          onCancelContext={cancelContext}
          onSendVoice={sendVoice}
          onOpenScheduler={openScheduler}
          offline={!outbox.online}
          onSendFile={sendFile}
          incomingFiles={dropped}
          onIncomingHandled={() => setDropped(null)}
        />
      ) : (
        <div className="readonly-bar">
          📢 Only admins can send messages in this group
        </div>
      )}

      {filesOpen && (
        <SharedFilesPanel
          messages={messages}
          currentUserId={meId}
          onClose={() => setFilesOpen(false)}
        />
      )}

      {schedulerOpen && (
        <SchedulerModal
          isGroup={isGroup}
          target={target}
          onClose={() => setSchedulerOpen(false)}
        />
      )}
    </div>
  );
}

export default ChatWindow;
