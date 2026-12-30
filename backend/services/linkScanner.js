/**
 * Module 4 - automatic malicious-link scanner.
 *
 * Every link in a message is checked before it is delivered:
 *   1. built-in + configurable blocklist            (MALICIOUS_DOMAINS)
 *   2. Google Safe Browsing lookup, when a key is set (SAFE_BROWSING_KEY)
 *   3. local heuristics (phishing / malware patterns)
 *
 * Result per link:  safe (score < 30) | suspicious (30-69) | blocked (70+)
 * The message is still stored, but the client shows a warning and refuses to
 * open "blocked" links without an explicit confirmation.
 */

const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+)/gi;

const SHORTENERS = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd",
  "buff.ly", "rebrand.ly", "cutt.ly", "shorturl.at", "tiny.cc", "rb.gy"
]);

const RISKY_TLDS = new Set([
  "zip", "mov", "xyz", "top", "tk", "ml", "ga", "cf", "gq", "click",
  "country", "work", "support", "loan", "men", "review", "download",
  "racing", "party", "stream", "gdn", "icu", "cyou", "monster"
]);

const BRANDS = {
  paypal: "paypal.com",
  google: "google.com",
  apple: "apple.com",
  icloud: "icloud.com",
  microsoft: "microsoft.com",
  office365: "office.com",
  amazon: "amazon.com",
  facebook: "facebook.com",
  instagram: "instagram.com",
  whatsapp: "whatsapp.com",
  netflix: "netflix.com",
  linkedin: "linkedin.com",
  paytm: "paytm.com",
  phonepe: "phonepe.com",
  hdfcbank: "hdfcbank.com",
  icicibank: "icicibank.com",
  sbi: "sbi.co.in"
};

const KEYWORDS = [
  "login", "signin", "verify", "verification", "secure", "update",
  "account", "password", "wallet", "gift", "prize", "winner", "claim",
  "otp", "kyc", "suspend", "unlock", "confirm", "bonus", "refund"
];

const BAD_EXT =
  /\.(exe|apk|scr|bat|cmd|msi|jar|vbs|ps1|dmg|pkg|hta|lnk)(\?|#|$)/i;

// Domains that are always treated as dangerous. The Google ones are the
// official Safe Browsing test pages, handy for trying the feature out.
const BUILT_IN_BLOCKLIST = [
  "testsafebrowsing.appspot.com",
  "malware.testing.google.test",
  "phishing.testing.google.test",
  "evil.example",
  "malware.example",
  "phishing.example"
];

const blocklist = () =>
  new Set([
    ...BUILT_IN_BLOCKLIST,
    ...(process.env.MALICIOUS_DOMAINS || "")
      .split(",")
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean)
  ]);

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "ac", "edu"]);

const registrable = (host) => {
  const parts = host.split(".");
  if (parts.length <= 2) return host;
  const tld = parts[parts.length - 1];
  const sld = parts[parts.length - 2];
  if (tld.length === 2 && SECOND_LEVEL.has(sld)) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
};

const isIp = (host) =>
  /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");

// strip trailing punctuation that is part of the sentence, not the link
const clean = (raw) => raw.replace(/[),.;:!?'"\]}]+$/g, "");

const extractUrls = (text = "") => {
  const found = new Set();
  let match;
  URL_RE.lastIndex = 0;
  while ((match = URL_RE.exec(text))) {
    const url = clean(match[1]);
    if (url) found.add(url);
  }
  return [...found].slice(0, 10);
};

const toStatus = (score) =>
  score >= 70 ? "blocked" : score >= 30 ? "suspicious" : "safe";

const heuristics = (raw) => {
  const reasons = [];
  let score = 0;
  const add = (points, reason) => {
    score += points;
    reasons.push(reason);
  };

  let url;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    return { score: 40, reasons: ["The link is malformed"] };
  }

  const host = url.hostname.toLowerCase();
  const full = url.href.toLowerCase();
  const domain = registrable(host);
  const tld = host.split(".").pop();

  if (blocklist().has(host) || blocklist().has(domain)) {
    return {
      score: 100,
      reasons: ["This domain is on the malicious-sites list"]
    };
  }

  if (url.username || url.password) {
    add(45, "Contains a hidden login part (user@) used to disguise the real site");
  }

  if (isIp(host)) {
    add(40, "Uses a raw IP address instead of a website name");
  }

  if (host.includes("xn--")) {
    add(35, "Uses look-alike (punycode) characters to imitate another site");
  }

  if (RISKY_TLDS.has(tld)) {
    add(22, `The “.${tld}” ending is often used for scams`);
  }

  if (SHORTENERS.has(host)) {
    add(18, "Shortened link - the real destination is hidden");
  }

  if (host.split(".").length >= 5) {
    add(15, "Unusually many sub-domains");
  }

  // brand name used on a domain that isn't the brand's own
  for (const [brand, official] of Object.entries(BRANDS)) {
    if (host.includes(brand) && domain !== official && !host.endsWith(`.${official}`)) {
      add(45, `Pretends to be ${brand} but is not ${official}`);
      break;
    }
  }

  const path = decodeURIComponent(
    (url.pathname + url.search).toLowerCase().replace(/%(?![0-9a-f]{2})/g, "")
  );
  const hits = KEYWORDS.filter((k) => path.includes(k) || host.includes(k));
  if (hits.length >= 3) {
    add(25, `Phishing-style wording in the link (${hits.slice(0, 3).join(", ")})`);
  } else if (hits.length === 2) {
    add(15, `Suspicious wording in the link (${hits.join(", ")})`);
  } else if (hits.length === 1) {
    add(6, `Contains “${hits[0]}” in the link`);
  }

  if (BAD_EXT.test(url.pathname)) {
    add(40, "Links directly to a program / installer file");
  }

  if (/^(javascript|data|vbscript):/i.test(raw)) {
    add(100, "Script link");
  }

  if (url.protocol === "http:") {
    add(10, "Not encrypted (http instead of https)");
  }

  if ((host.match(/-/g) || []).length >= 3) {
    add(10, "Many hyphens in the site name");
  }

  if (url.port && !["80", "443"].includes(url.port)) {
    add(10, `Unusual port :${url.port}`);
  }

  if (full.length > 180) {
    add(8, "Extremely long link");
  }

  return { score: Math.min(score, 100), reasons };
};

/** Optional online check with Google Safe Browsing (v4). */
const safeBrowsing = async (urls) => {
  const key = process.env.SAFE_BROWSING_KEY;
  if (!key || urls.length === 0 || typeof fetch !== "function") {
    return new Map();
  }

  try {
    const response = await fetch(
      `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${key}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client: { clientId: "real-time-chat", clientVersion: "1.0.0" },
          threatInfo: {
            threatTypes: [
              "MALWARE",
              "SOCIAL_ENGINEERING",
              "UNWANTED_SOFTWARE",
              "POTENTIALLY_HARMFUL_APPLICATION"
            ],
            platformTypes: ["ANY_PLATFORM"],
            threatEntryTypes: ["URL"],
            threatEntries: urls.map((url) => ({
              url: /^https?:\/\//i.test(url) ? url : `http://${url}`
            }))
          }
        }),
        signal: AbortSignal.timeout(4000)
      }
    );

    if (!response.ok) return new Map();

    const data = await response.json();
    const map = new Map();

    (data.matches || []).forEach((match) => {
      const found = urls.find(
        (u) =>
          (/^https?:\/\//i.test(u) ? u : `http://${u}`) ===
          match.threat.url
      );
      if (found) map.set(found, match.threatType);
    });

    return map;
  } catch (error) {
    // an unreachable scanner must never stop people from chatting
    console.error("Safe Browsing check failed:", error.message);
    return new Map();
  }
};

const THREAT_TEXT = {
  MALWARE: "Google Safe Browsing flags this link as malware",
  SOCIAL_ENGINEERING: "Google Safe Browsing flags this link as phishing",
  UNWANTED_SOFTWARE: "Google Safe Browsing flags this link for unwanted software",
  POTENTIALLY_HARMFUL_APPLICATION:
    "Google Safe Browsing flags this link as a harmful app"
};

/**
 * @returns {{ status: "safe"|"suspicious"|"blocked", links: Array }}
 */
const scanText = async (...texts) => {
  const urls = [
    ...new Set(texts.flatMap((t) => extractUrls(t || "")))
  ].slice(0, 10);

  if (urls.length === 0) return { status: "safe", links: [] };

  const online = await safeBrowsing(urls);

  const links = urls.map((url) => {
    const { score, reasons } = heuristics(url);
    let finalScore = score;
    const list = [...reasons];

    if (online.has(url)) {
      finalScore = 100;
      list.unshift(THREAT_TEXT[online.get(url)] || "Flagged as dangerous");
    }

    return {
      url,
      score: finalScore,
      status: toStatus(finalScore),
      reasons: list
    };
  });

  const rank = { safe: 0, suspicious: 1, blocked: 2 };
  const status = links.reduce(
    (worst, l) => (rank[l.status] > rank[worst] ? l.status : worst),
    "safe"
  );

  // only keep details for links that need a warning (keeps documents small)
  return {
    status,
    links: links.filter((l) => l.status !== "safe")
  };
};

module.exports = { scanText, extractUrls };
