import { useCallback, useEffect, useState } from "react";

import api from "../services/api";
import socket from "../services/socket";
import { errMsg } from "../utils/format";
import { checkLinks } from "../services/linkCheck";
import LinkWarningDialog from "./LinkWarningDialog";
import useSensitiveGuard from "../services/useSensitiveGuard";

const pad = (n) => String(n).padStart(2, "0");

// value for <input type="datetime-local"> (local time)
const toLocalInput = (date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;

const inMinutes = (minutes) =>
  toLocalInput(new Date(Date.now() + minutes * 60000));

const nextBirthdayAt9 = (birthday) => {
  if (!birthday) return null;

  const b = new Date(birthday);
  const now = new Date();

  let next = new Date(
    now.getFullYear(),
    b.getUTCMonth(),
    b.getUTCDate(),
    9,
    0
  );

  if (next < now) {
    next = new Date(
      now.getFullYear() + 1,
      b.getUTCMonth(),
      b.getUTCDate(),
      9,
      0
    );
  }

  return next;
};

const whenLabel = (value) =>
  new Date(value).toLocaleString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const KIND_ICON = { message: "✉️", birthday: "🎂", meeting: "📅" };

const REMINDERS = [
  { value: 0, label: "No reminder" },
  { value: 5, label: "5 minutes before" },
  { value: 10, label: "10 minutes before" },
  { value: 15, label: "15 minutes before" },
  { value: 30, label: "30 minutes before" },
  { value: 60, label: "1 hour before" },
  { value: 1440, label: "1 day before" },
];

/**
 * Module 3 - schedule a message, a birthday wish or a meeting invite
 * for the chat that is currently open (person or group).
 */
function SchedulerModal({ isGroup, target, onClose }) {
  const [tab, setTab] = useState("message");
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [riskDialog, setRiskDialog] = useState(null);

  const firstName = (target.name || "").split(" ")[0];

  const [message, setMessage] = useState({
    text: "",
    sendAt: inMinutes(60),
  });

  const [birthday, setBirthday] = useState({
    text: isGroup
      ? "🎂 Happy Birthday! Wishing you an amazing year ahead 🎉"
      : `🎂 Happy Birthday, ${firstName}! Wishing you a wonderful year ahead 🎉`,
    sendAt: toLocalInput(
      nextBirthdayAt9(target.birthday) ||
        new Date(Date.now() + 24 * 3600000)
    ),
    repeatYearly: true,
  });

  const [meeting, setMeeting] = useState({
    title: "",
    startsAt: inMinutes(24 * 60),
    link: "",
    location: "",
    note: "",
    remindMinutes: 15,
    sendNow: true,
  });

  const scope = isGroup
    ? { groupId: target._id }
    : { receiver: target._id };

  const load = useCallback(async () => {
    try {
      const response = await api.get("/schedule", {
        params: isGroup
          ? { groupId: target._id }
          : { receiver: target._id },
      });
      setItems(response.data);
    } catch {
      /* list is optional */
    }
  }, [isGroup, target._id]);

  useEffect(() => {
    load();

    // refresh when something got delivered
    socket.on("scheduleUpdated", load);
    return () => socket.off("scheduleUpdated", load);
  }, [load]);

  const sensitive = useSensitiveGuard();

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    setDone("");

    let payload;

    if (tab === "message") {
      if (!message.text.trim()) {
        return setError("Write the message first");
      }
      payload = {
        kind: "message",
        text: message.text,
        sendAt: new Date(message.sendAt).toISOString(),
      };
    } else if (tab === "birthday") {
      if (!birthday.text.trim()) {
        return setError("Write the birthday wish first");
      }
      payload = {
        kind: "birthday",
        text: birthday.text,
        sendAt: new Date(birthday.sendAt).toISOString(),
        repeatYearly: birthday.repeatYearly,
      };
    } else {
      if (!meeting.title.trim()) {
        return setError("Give the meeting a title");
      }
      if (new Date(meeting.startsAt) <= new Date()) {
        return setError("Meeting time must be in the future");
      }

      const start = new Date(meeting.startsAt);

      // "send later" = the invite itself goes out at reminder time
      const lead = (meeting.remindMinutes || 1) * 60000;
      const invite = new Date(
        Math.max(Date.now(), start.getTime() - lead)
      );

      payload = {
        kind: "meeting",
        text: meeting.note,
        sendAt: (meeting.sendNow ? new Date() : invite).toISOString(),
        meeting: {
          title: meeting.title,
          startsAt: start.toISOString(),
          link: meeting.link,
          location: meeting.location,
          remindMinutes: meeting.sendNow ? meeting.remindMinutes : 0,
        },
      };
    }

    // private details in the text? ask before it is scheduled
    if (payload.text?.trim()) {
      const reviewed = await sensitive.review(payload.text);

      if (reviewed === null) return;

      payload = { ...payload, text: reviewed };
    }

    setBusy(true);

    // risky link in the text or the meeting link -> popup first
    const meetingLink = payload.meeting?.link
      ? /^https?:\/\//i.test(payload.meeting.link)
        ? payload.meeting.link
        : `https://${payload.meeting.link}`
      : "";

    const risk = await checkLinks(payload.text, meetingLink);

    if (risk) {
      setBusy(false);
      setRiskDialog({ risk, payload });
      return;
    }

    await schedule(payload);
  };

  const schedule = async (payload) => {
    setRiskDialog(null);
    setBusy(true);

    try {
      await api.post("/schedule", { ...scope, ...payload });

      setDone(
        payload.kind === "meeting" && meeting.sendNow
          ? "✅ Invite sent - a reminder is scheduled"
          : "✅ Scheduled!"
      );

      if (payload.kind === "message") {
        setMessage((m) => ({ ...m, text: "" }));
      }

      load();
    } catch (err) {
      setError(errMsg(err, "Could not schedule"));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id) => {
    try {
      await api.delete(`/schedule/${id}`);
      setItems((previous) => previous.filter((i) => i._id !== id));
    } catch (err) {
      setError(errMsg(err));
    }
  };

  const pending = items.filter((i) => i.status === "pending");
  const recent = items.filter((i) => i.status !== "pending");

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      {sensitive.dialog}

      {riskDialog && (
        <LinkWarningDialog
          mode="send"
          status={riskDialog.risk.status}
          links={riskDialog.risk.links}
          onCancel={() => setRiskDialog(null)}
          onConfirm={() => schedule(riskDialog.payload)}
        />
      )}

      <div
        className="modal scheduler-modal"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h2>📅 Schedule for {target.name}</h2>

          <button type="button" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="scheduler-tabs">
          {[
            ["message", "✉️ Message"],
            ["birthday", "🎂 Birthday"],
            ["meeting", "📅 Meeting"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={tab === key ? "active" : ""}
              onClick={() => {
                setTab(key);
                setError("");
                setDone("");
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <form onSubmit={submit}>
          {tab === "message" && (
            <>
              <label className="field-label">Message</label>
              <textarea
                className="modal-input"
                rows={3}
                maxLength={1000}
                placeholder="What should be sent?"
                value={message.text}
                onChange={(e) =>
                  setMessage({ ...message, text: e.target.value })
                }
              />

              <label className="field-label">Send at</label>
              <input
                className="modal-input"
                type="datetime-local"
                min={toLocalInput(new Date())}
                value={message.sendAt}
                onChange={(e) =>
                  setMessage({ ...message, sendAt: e.target.value })
                }
              />

              <div className="quick-times">
                {[
                  ["In 1 hour", 60],
                  ["Tonight 8 pm", null],
                  ["Tomorrow 9 am", "tomorrow"],
                ].map(([label, value]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      let d;
                      if (typeof value === "number") {
                        d = new Date(Date.now() + value * 60000);
                      } else if (value === "tomorrow") {
                        d = new Date();
                        d.setDate(d.getDate() + 1);
                        d.setHours(9, 0, 0, 0);
                      } else {
                        d = new Date();
                        d.setHours(20, 0, 0, 0);
                        if (d < new Date()) d.setDate(d.getDate() + 1);
                      }
                      setMessage({
                        ...message,
                        sendAt: toLocalInput(d),
                      });
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}

          {tab === "birthday" && (
            <>
              {!isGroup && target.birthday ? (
                <span className="modal-hint">
                  🎈 {firstName}'s birthday is on{" "}
                  {new Date(target.birthday).toLocaleDateString([], {
                    day: "numeric",
                    month: "long",
                    timeZone: "UTC",
                  })}
                  . The time below is set to that day at 9:00 am.
                </span>
              ) : (
                <span className="modal-hint">
                  {isGroup
                    ? "Pick the day and time the wish should be posted."
                    : `${firstName} hasn't added a birthday - choose the date yourself.`}
                </span>
              )}

              <label className="field-label">Birthday wish</label>
              <textarea
                className="modal-input"
                rows={3}
                maxLength={1000}
                value={birthday.text}
                onChange={(e) =>
                  setBirthday({ ...birthday, text: e.target.value })
                }
              />

              <label className="field-label">Send at</label>
              <input
                className="modal-input"
                type="datetime-local"
                min={toLocalInput(new Date())}
                value={birthday.sendAt}
                onChange={(e) =>
                  setBirthday({ ...birthday, sendAt: e.target.value })
                }
              />

              <label className="check-row">
                <input
                  type="checkbox"
                  checked={birthday.repeatYearly}
                  onChange={(e) =>
                    setBirthday({
                      ...birthday,
                      repeatYearly: e.target.checked,
                    })
                  }
                />
                Repeat every year
              </label>
            </>
          )}

          {tab === "meeting" && (
            <>
              <label className="field-label">Title</label>
              <input
                className="modal-input"
                placeholder="Project sync"
                maxLength={100}
                value={meeting.title}
                onChange={(e) =>
                  setMeeting({ ...meeting, title: e.target.value })
                }
              />

              <label className="field-label">Meeting starts</label>
              <input
                className="modal-input"
                type="datetime-local"
                min={toLocalInput(new Date())}
                value={meeting.startsAt}
                onChange={(e) =>
                  setMeeting({ ...meeting, startsAt: e.target.value })
                }
              />

              <label className="field-label">
                Meeting link (Meet, Zoom, Teams…)
              </label>
              <input
                className="modal-input"
                placeholder="https://meet.google.com/…"
                value={meeting.link}
                onChange={(e) =>
                  setMeeting({ ...meeting, link: e.target.value })
                }
              />

              <label className="field-label">Location (optional)</label>
              <input
                className="modal-input"
                placeholder="Conference room 2"
                maxLength={120}
                value={meeting.location}
                onChange={(e) =>
                  setMeeting({ ...meeting, location: e.target.value })
                }
              />

              <label className="field-label">Note (optional)</label>
              <input
                className="modal-input"
                maxLength={300}
                value={meeting.note}
                onChange={(e) =>
                  setMeeting({ ...meeting, note: e.target.value })
                }
              />

              <label className="field-label">Reminder</label>
              <select
                className="modal-input"
                value={meeting.remindMinutes}
                onChange={(e) =>
                  setMeeting({
                    ...meeting,
                    remindMinutes: Number(e.target.value),
                  })
                }
              >
                {REMINDERS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>

              <label className="check-row">
                <input
                  type="checkbox"
                  checked={meeting.sendNow}
                  onChange={(e) =>
                    setMeeting({
                      ...meeting,
                      sendNow: e.target.checked,
                    })
                  }
                />
                Send the invite now (otherwise it is sent at the reminder time)
              </label>
            </>
          )}

          {error && <div className="modal-note error">{error}</div>}
          {done && !error && (
            <div className="modal-note success">{done}</div>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn ghost"
              onClick={onClose}
            >
              Close
            </button>

            <button
              type="submit"
              className="btn primary"
              disabled={busy}
            >
              {busy ? "Scheduling..." : "Schedule"}
            </button>
          </div>
        </form>

        {(pending.length > 0 || recent.length > 0) && (
          <div className="scheduled-list">
            {pending.length > 0 && (
              <>
                <h4>Upcoming</h4>

                {pending.map((item) => (
                  <div key={item._id} className="scheduled-item">
                    <span className="si-icon">
                      {KIND_ICON[item.kind]}
                    </span>

                    <div className="si-body">
                      <strong>
                        {item.kind === "meeting"
                          ? item.meeting.title
                          : item.text}
                      </strong>

                      <span>
                        {whenLabel(item.sendAt)}
                        {item.repeatYearly ? " · every year" : ""}
                      </span>
                    </div>

                    <button
                      type="button"
                      title="Cancel"
                      onClick={() => cancel(item._id)}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </>
            )}

            {recent.length > 0 && (
              <>
                <h4>Recently</h4>

                {recent.map((item) => (
                  <div
                    key={item._id}
                    className="scheduled-item done"
                  >
                    <span className="si-icon">
                      {KIND_ICON[item.kind]}
                    </span>

                    <div className="si-body">
                      <strong>
                        {item.kind === "meeting"
                          ? item.meeting.title
                          : item.text}
                      </strong>

                      <span>
                        {item.status === "failed"
                          ? `Failed: ${item.error}`
                          : `Sent ${whenLabel(item.sentAt || item.sendAt)}`}
                      </span>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default SchedulerModal;
