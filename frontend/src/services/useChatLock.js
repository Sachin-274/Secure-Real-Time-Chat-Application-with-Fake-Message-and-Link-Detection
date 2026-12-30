import { useCallback, useEffect, useRef, useState } from "react";

import api from "./api";

const cacheKey = (userId) => `lock:${userId}`;

const readCache = (userId) => {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(userId)) || "null");
  } catch {
    return null;
  }
};

/**
 * Keeps track of whether the chat is locked.
 *  - the screen starts locked whenever the lock is on (a cached copy of the
 *    setting avoids a flash of unlocked chats while the server answers)
 *  - it locks again after the chosen idle time, or on demand
 */
function useChatLock(userId) {
  const cached = userId ? readCache(userId) : null;

  const [settings, setSettings] = useState(
    cached || { enabled: false, autoLockMinutes: 5, biometrics: [] }
  );
  const [ready, setReady] = useState(!!cached);
  const [locked, setLocked] = useState(!!cached?.enabled);

  const idleTimer = useRef(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const remember = useCallback(
    (next) => {
      setSettings(next);

      try {
        localStorage.setItem(cacheKey(userId), JSON.stringify(next));
      } catch {
        /* ignore */
      }
    },
    [userId]
  );

  const refresh = useCallback(
    async (lockIfEnabled = false) => {
    try {
      const response = await api.get("/lock/status");
      remember(response.data);

      if (!response.data.enabled) setLocked(false);
      else if (lockIfEnabled) setLocked(true);

      return response.data;
    } catch {
      return null;
    } finally {
      setReady(true);
    }
    },
    [remember]
  );

  useEffect(() => {
    if (!userId) return;

    const stored = readCache(userId);

    if (stored) {
      setSettings(stored);
      setLocked(!!stored.enabled);
      setReady(true);
    }

    // first visit on this device: lock right away if the account has a lock
    refresh(!stored);
  }, [userId, refresh]);

  const lock = useCallback(() => {
    if (settingsRef.current.enabled) setLocked(true);
  }, []);

  const unlock = useCallback(() => setLocked(false), []);

  // lock after a period without any activity
  useEffect(() => {
    if (!settings.enabled || locked || !settings.autoLockMinutes) return;

    const limit = settings.autoLockMinutes * 60 * 1000;

    const arm = () => {
      clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(() => setLocked(true), limit);
    };

    const events = ["mousemove", "keydown", "pointerdown", "touchstart", "wheel"];
    events.forEach((name) =>
      window.addEventListener(name, arm, { passive: true })
    );

    arm();

    return () => {
      clearTimeout(idleTimer.current);
      events.forEach((name) => window.removeEventListener(name, arm));
    };
  }, [settings.enabled, settings.autoLockMinutes, locked]);

  // a tab left in the background for a while also locks
  useEffect(() => {
    if (!settings.enabled || locked || !settings.autoLockMinutes) return;

    let hiddenAt = 0;

    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
      } else if (
        hiddenAt &&
        Date.now() - hiddenAt > settings.autoLockMinutes * 60 * 1000
      ) {
        setLocked(true);
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    return () =>
      document.removeEventListener("visibilitychange", onVisibility);
  }, [settings.enabled, settings.autoLockMinutes, locked]);

  return {
    settings,
    ready,
    locked: settings.enabled && locked,
    lock,
    unlock,
    refresh,
    setSettings: remember,
  };
}

export default useChatLock;
