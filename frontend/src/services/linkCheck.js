import api from "./api";
import { hasLink } from "../utils/links";

/**
 * Asks the server to scan the links in some text (Module 5).
 * Returns the scan result when something is risky, otherwise null.
 * If the scan can't run (offline, server down) it returns null so the
 * person is never blocked from chatting - the server scans again on delivery.
 */
export async function checkLinks(...texts) {
  const joined = texts.filter(Boolean).join("\n");

  if (!hasLink(joined) || !navigator.onLine) return null;

  try {
    const response = await api.post("/security/scan", {
      text: joined,
    });

    return response.data.status !== "safe" ? response.data : null;
  } catch {
    return null;
  }
}
