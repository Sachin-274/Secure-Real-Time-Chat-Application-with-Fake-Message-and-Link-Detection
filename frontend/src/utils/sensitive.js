/**
 * Spots private details in a message BEFORE it is sent (bank account and
 * card numbers, ATM / UPI PINs, OTPs, CVV, Aadhaar, PAN, passwords...).
 *
 * Runs only in the browser - the text is never sent anywhere to be checked.
 * Numbers that could be anything (a long digit string) are only flagged when
 * they pass the real checksum (Luhn for cards, Verhoeff for Aadhaar, mod-97
 * for IBAN) or when a keyword such as "pin" or "account" sits right next to
 * them, so ordinary chat doesn't trigger the pop-up.
 */

export const TYPES = {
  card: { label: "Card number", icon: "💳" },
  cvv: { label: "Card CVV / security code", icon: "💳" },
  pin: { label: "ATM / card / UPI PIN", icon: "🔢" },
  otp: { label: "One-time password (OTP)", icon: "📲" },
  account: { label: "Bank account number", icon: "🏦" },
  ifsc: { label: "IFSC code (with account number)", icon: "🏦" },
  iban: { label: "Bank account (IBAN)", icon: "🏦" },
  aadhaar: { label: "Aadhaar number", icon: "🪪" },
  pan: { label: "PAN number", icon: "🪪" },
  ssn: { label: "Social Security number", icon: "🪪" },
  password: { label: "Password", icon: "🔑" },
};

// things that should never be shared with anybody
export const NEVER_SHARE = new Set(["pin", "otp", "cvv", "password"]);

// ---------- checksums ----------

const luhn = (digits) => {
  let sum = 0;
  let double = false;

  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }

  return sum % 10 === 0;
};

const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

const verhoeff = (digits) => {
  let c = 0;
  const rev = digits.split("").reverse();
  rev.forEach((ch, i) => {
    c = D[c][P[i % 8][Number(ch)]];
  });
  return c === 0;
};

const ibanOk = (iban) => {
  const moved = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;

  for (const ch of moved) {
    const value = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const digit of value) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }

  return remainder === 1;
};

const onlyDigits = (s) => s.replace(/\D/g, "");

// ---------- detection ----------

const FILL = String.raw`(?:[\s:=\-]|\bis\b|\bwas\b)*`;

/**
 * @returns {Array<{type, start, end, keep}>}  sorted by position.
 *   start/end = the secret part of the text, keep = characters to leave
 *   visible at the end when masking (last 4 of a card, for example).
 */
export function detectSensitive(text = "") {
  const found = [];

  const overlaps = (start, end) =>
    found.some((f) => start < f.end && end > f.start);

  const add = (type, start, end, keep = 0) => {
    if (end > start && !overlaps(start, end)) {
      found.push({ type, start, end, keep });
    }
  };

  // the secret value is the last capture group
  const scan = (regex, type, { keep = 0, accept = () => true } = {}) => {
    regex.lastIndex = 0;
    let m;

    while ((m = regex.exec(text))) {
      const value = m[m.length - 1] ?? m[0];
      const offset = m[0].lastIndexOf(value);
      const start = m.index + (m.length > 1 ? offset : 0);
      const end = start + value.length;

      if (accept(value, m)) add(type, start, end, keep);
      if (m[0].length === 0) regex.lastIndex += 1;
    }
  };

  // --- things with a keyword next to them (strongest signal) ---

  scan(
    new RegExp(
      String.raw`\b(?:cvv2?|cvc2?|cid|security\s+code)\b[^\d\n]{0,15}(\d{3,4})\b`,
      "gi"
    ),
    "cvv"
  );

  scan(
    new RegExp(
      String.raw`\b(?:m-?pin|t-?pin|atm\s*pin|upi\s*pin|debit\s*pin|card\s*pin|pin(?:\s*number|\s*no\.?)?)\b(?!\s*-?\s*code)(?:[\s:=\-]|\bis\b|\bwas\b|\bnumber\b)*(\d{4}|\d{6})\b`,
      "gi"
    ),
    "pin"
  );

  scan(
    /\b(\d{4}|\d{6})\b\s*(?:is|was)\s*(?:my|the|our)?\s*(?:atm|debit|upi|card|m|t)?-?\s*pin\b/gi,
    "pin"
  );

  scan(
    new RegExp(
      String.raw`\b(?:otp|one[- ]time[- ](?:password|pin|code)|verification\s+code|auth(?:entication)?\s+code)\b${FILL}(\d{4,8})\b`,
      "gi"
    ),
    "otp"
  );

  scan(
    /\b(\d{4,8})\b\s*(?:is|was)\s*(?:your|my|the)\s*(?:otp|verification code|one[- ]time)/gi,
    "otp"
  );

  scan(
    new RegExp(
      String.raw`\b(?:a\/c|acc(?:oun)?t|acct)\b\.?\s*(?:no\.?|number|num|#)?${FILL}(\d{9,18})\b`,
      "gi"
    ),
    "account",
    { keep: 4 }
  );

  // a password that is clearly spelled out ("password: Welcome@123")
  scan(
    new RegExp(
      String.raw`\b(?:password|passwd|pwd|passcode|pass\s?word)\b\s*((?:is|was|:|=|-)+)\s*(\S{4,40})`,
      "gi"
    ),
    "password",
    {
      accept: (value, m) => {
        const explicit = /[:=]/.test(m[1]);
        return explicit || /[\d\W_]/.test(value.replace(/[.,!?]+$/, ""));
      },
    }
  );

  // --- numbers recognised by their own checksum ---

  scan(/(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])/g, "card", {
    keep: 4,
    accept: (value) => {
      const digits = onlyDigits(value);
      return digits.length >= 13 && digits.length <= 19 && luhn(digits);
    },
  });

  scan(/(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)/g, "aadhaar", {
    keep: 4,
    accept: (value) => verhoeff(onlyDigits(value)),
  });

  scan(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, "iban", {
    keep: 4,
    accept: (value) => ibanOk(value),
  });

  scan(/\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g, "pan", { keep: 4 });

  scan(/\b\d{3}-\d{2}-\d{4}\b/g, "ssn", { keep: 4 });

  // an IFSC alone is public; next to an account number it is "bank details"
  if (found.some((f) => f.type === "account" || f.type === "iban")) {
    scan(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, "ifsc");
  }

  return found.sort((a, b) => a.start - b.start);
}

// one entry per kind, in the order they appear
export const kindsOf = (found) => [
  ...new Set(found.map((f) => f.type)),
];

// replaces the secret parts with dots: 4111 1111 1111 1111 -> •••• •••• •••• 1111
export function maskSensitive(text, found) {
  let out = "";
  let cursor = 0;

  found.forEach(({ start, end, keep }) => {
    out += text.slice(cursor, start);

    const part = text.slice(start, end);
    const visibleFrom = Math.max(0, onlyDigitsAndLetters(part) - keep);
    let seen = 0;

    for (const ch of part) {
      if (/[A-Za-z0-9]/.test(ch)) {
        out += seen < visibleFrom ? "•" : ch;
        seen += 1;
      } else {
        out += ch;
      }
    }

    cursor = end;
  });

  return out + text.slice(cursor);
}

const onlyDigitsAndLetters = (s) => (s.match(/[A-Za-z0-9]/g) || []).length;

// splits text into plain and private pieces (to highlight them)
export function highlightParts(text, found) {
  const parts = [];
  let cursor = 0;

  found.forEach(({ start, end }) => {
    if (start > cursor) {
      parts.push({ secret: false, value: text.slice(cursor, start) });
    }
    parts.push({ secret: true, value: text.slice(start, end) });
    cursor = end;
  });

  if (cursor < text.length) {
    parts.push({ secret: false, value: text.slice(cursor) });
  }

  return parts;
}
