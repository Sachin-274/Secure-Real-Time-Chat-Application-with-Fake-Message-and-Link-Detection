import { useEffect, useRef, useState } from "react";

import api from "../services/api";
import socket from "../services/socket";
import { clockTime } from "../utils/format";
import useSensitiveGuard from "../services/useSensitiveGuard";

const idOf = (value) => String(value?._id || value || "");

const describe = (m) => {
  if (m.isDeleted) return "🚫 This message was deleted";
  if (m.messageType === "voice") return "🎤 Voice message";
  if (m.messageType === "call") return `📞 ${m.text}`;
  if (m.messageType === "meeting") return `📅 ${m.text}`;
  if (m.messageType === "image") {
    return `🖼️ Photo${m.text ? ` · ${m.text}` : ""}`;
  }
  if (m.messageType === "file") {
    return `📎 ${m.attachment?.originalName || "File"}${
      m.text ? ` · ${m.text}` : ""
    }`;
  }
  return m.text;
};

/**
 * The message section next to a call.
 *   mode="user"  -> chat with the other person
 *   mode="group" -> the group's chat
 */
function InCallChat({ mode, target, currentUser }) {
  const isGroup = mode === "group";

  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const endRef = useRef(null);
  const sensitive = useSensitiveGuard();

  const meId = String(currentUser.id);
  const targetId = String(target._id);

  useEffect(() => {
    const url = isGroup
      ? `/messages/group/${targetId}`
      : `/messages/${targetId}`;

    api
      .get(url)
      .then((response) =>
        setMessages(
          (isGroup ? response.data.messages : response.data).slice(-60)
        )
      )
      .catch(() => {});
  }, [targetId, isGroup]);

  useEffect(() => {
    const add = (message) =>
      setMessages((previous) =>
        previous.some((m) => m._id === message._id)
          ? previous
          : [...previous, message]
      );

    const onNew = (message) => {
      if (isGroup) return;

      const sender = idOf(message.sender);
      const receiver = idOf(message.receiver);

      const inChat =
        (sender === targetId && receiver === meId) ||
        (sender === meId && receiver === targetId);

      if (inChat) add(message);
    };

    const onGroup = (message) => {
      if (isGroup && idOf(message.group) === targetId) add(message);
    };

    const onUpdated = (message) =>
      setMessages((previous) =>
        previous.map((m) =>
          m._id === message._id ? { ...m, ...message } : m
        )
      );

    socket.on("newMessage", onNew);
    socket.on("groupMessage", onGroup);
    socket.on("messageUpdated", onUpdated);

    return () => {
      socket.off("newMessage", onNew);
      socket.off("groupMessage", onGroup);
      socket.off("messageUpdated", onUpdated);
    };
  }, [targetId, meId, isGroup]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const send = async (e) => {
    e.preventDefault();

    let value = text.trim();
    if (!value || sensitive.pending) return;

    // private details (PIN, card, bank account...) -> confirm first
    const reviewed = await sensitive.review(value);
    if (reviewed === null) return;

    value = reviewed;
    setText("");

    try {
      const response = isGroup
        ? await api.post(`/messages/group/${targetId}`, { text: value })
        : await api.post("/messages", { receiver: targetId, text: value });

      setMessages((previous) =>
        previous.some((m) => m._id === response.data._id)
          ? previous
          : [...previous, response.data]
      );
    } catch {
      setText(value);
    }
  };

  return (
    <aside className="incall-chat">
      <div className="incall-chat-head">
        💬 {isGroup ? target.name : `Messages with ${target.name}`}
      </div>

      <div className="incall-chat-list">
        {messages.map((m) => {
          if (m.messageType === "system") {
            return (
              <div key={m._id} className="incall-system">
                {m.text}
              </div>
            );
          }

          const mine = idOf(m.sender) === meId;

          return (
            <div
              key={m._id}
              className={`incall-msg ${mine ? "mine" : ""}`}
            >
              <div className="incall-bubble">
                {isGroup && !mine && (
                  <strong className="incall-author">
                    {m.sender?.name}
                  </strong>
                )}

                {describe(m)}

                {m.securityStatus && m.securityStatus !== "safe" && (
                  <div className="incall-flag">
                    ⚠ Link flagged as{" "}
                    {m.securityStatus === "blocked"
                      ? "dangerous"
                      : "suspicious"}
                  </div>
                )}
              </div>

              <span>{clockTime(m.createdAt)}</span>
            </div>
          );
        })}

        <div ref={endRef} />
      </div>

      {sensitive.dialog}

      <form className="incall-chat-input" onSubmit={send}>
        <input
          placeholder="Type a message..."
          value={text}
          onChange={(e) => setText(e.target.value)}
        />

        <button type="submit" title="Send">
          ➤
        </button>
      </form>
    </aside>
  );
}

export default InCallChat;
