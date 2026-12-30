import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import api from "./api";
import { API_ORIGIN } from "../utils/media";
import { errMsg } from "../utils/format";

/**
 * Module 4 - sending without internet.
 *
 * While the device has no connection a person can still write messages,
 * but only OFFLINE_DAILY_LIMIT per calendar day. They wait in a queue that
 * is kept in localStorage (so a page reload doesn't lose them) and are sent,
 * in order, as soon as the connection is back.
 *
 * The server checks the same limit again (backend/services/offlineQueue.js)
 * and ignores a retry of a message it already stored (clientId).
 */
export const OFFLINE_DAILY_LIMIT = 5;

const pad = (n) => String(n).padStart(2, "0");

export const today = (date = new Date()) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}`;

const queueKey = (id) => `outbox:${id}`;
const countKey = (id) => `outboxCount:${id}`;

const read = (key, fallback) => {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
};

const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full / blocked - the queue still works in memory */
  }
};

const usedToday = (userId) => {
  if (!userId) return 0;
  const saved = read(countKey(userId), null);
  return saved && saved.day === today() ? saved.count : 0;
};

// can the API actually be reached? (navigator.onLine can say "yes" on a dead wifi)
const probe = async () => {
  try {
    const response = await fetch(`${API_ORIGIN}/`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    return response.ok;
  } catch {
    return false;
  }
};

function useOutbox(userId, callbacks = {}) {
  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  const [unreachable, setUnreachable] = useState(false);

  const [queue, setQueue] = useState([]);
  const [used, setUsed] = useState(0);

  const queueRef = useRef([]);
  const flushing = useRef(false);
  const callbacksRef = useRef(callbacks);

  useEffect(() => {
    callbacksRef.current = callbacks;
  });

  const online = browserOnline && !unreachable;

  // ---------- load this user's queue ----------

  useEffect(() => {
    if (!userId) return;

    const saved = read(queueKey(userId), []);

    queueRef.current = saved;
    setQueue(saved);
    setUsed(usedToday(userId));
  }, [userId]);

  // a new day starts with a fresh allowance
  useEffect(() => {
    if (!userId) return;

    const id = setInterval(
      () => setUsed(usedToday(userId)),
      60000
    );

    return () => clearInterval(id);
  }, [userId]);

  const save = useCallback(
    (next) => {
      queueRef.current = next;
      setQueue(next);
      if (userId) write(queueKey(userId), next);
    },
    [userId]
  );

  // ---------- connection state ----------

  useEffect(() => {
    const goOnline = () => {
      setBrowserOnline(true);
      setUnreachable(false);
    };
    const goOffline = () => setBrowserOnline(false);

    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);

    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  // browser says online, but a request just failed -> treat as offline until the API answers
  useEffect(() => {
    if (!unreachable) return;

    const id = setInterval(async () => {
      if (await probe()) setUnreachable(false);
    }, 8000);

    return () => clearInterval(id);
  }, [unreachable]);

  const reportNetworkError = useCallback(() => {
    if (navigator.onLine) setUnreachable(true);
  }, []);

  // ---------- queue a message ----------

  const enqueue = useCallback(
    (item) => {
      if (!userId) {
        return { ok: false, reason: "Not signed in" };
      }

      const count = usedToday(userId);

      if (count >= OFFLINE_DAILY_LIMIT) {
        return {
          ok: false,
          reason: `Offline limit reached - without internet you can send only ${OFFLINE_DAILY_LIMIT} messages per day`,
        };
      }

      const entry = {
        ...item,
        offlineDay: today(),
        queuedAt: new Date().toISOString(),
      };

      write(countKey(userId), {
        day: today(),
        count: count + 1,
      });

      setUsed(count + 1);
      save([...queueRef.current, entry]);

      return { ok: true };
    },
    [userId, save]
  );

  const cancel = useCallback(
    (clientId) => {
      save(queueRef.current.filter((q) => q.clientId !== clientId));
    },
    [save]
  );

  // ---------- send everything that is waiting ----------

  const flush = useCallback(async () => {
    if (flushing.current || !userId) return;
    if (queueRef.current.length === 0) return;

    flushing.current = true;

    let sent = 0;

    try {
      while (queueRef.current.length > 0 && navigator.onLine) {
        const item = queueRef.current[0];

        const url =
          item.kind === "group"
            ? `/messages/group/${item.targetId}`
            : "/messages";

        const body = {
          text: item.text,
          replyTo: item.replyTo || undefined,
          clientId: item.clientId,
          offlineDay: item.offlineDay,
        };

        if (item.kind !== "group") body.receiver = item.targetId;

        try {
          const response = await api.post(url, body);

          save(queueRef.current.slice(1));
          sent += 1;

          setUnreachable(false);
          callbacksRef.current.onSent?.(item, response.data);
        } catch (error) {
          const status = error.response?.status;

          // no connection / server trouble / expired login: keep it, try again later
          if (!error.response || status >= 500 || status === 401) {
            break;
          }

          // refused (not in the group any more, limit, ...): give up on this one
          save(queueRef.current.slice(1));
          callbacksRef.current.onFailed?.(item, errMsg(error));
        }
      }
    } finally {
      flushing.current = false;
    }

    if (sent > 0) callbacksRef.current.onFlushed?.(sent);
  }, [userId, save]);

  // when we are back online - and every 15 s while something is waiting
  useEffect(() => {
    if (!online || queue.length === 0) return;

    flush();

    const id = setInterval(flush, 15000);
    return () => clearInterval(id);
  }, [online, queue.length, flush]);

  return {
    online,
    queue,
    used,
    limit: OFFLINE_DAILY_LIMIT,
    remaining: Math.max(0, OFFLINE_DAILY_LIMIT - used),
    enqueue,
    cancel,
    flush,
    reportNetworkError,
  };
}

export default useOutbox;
