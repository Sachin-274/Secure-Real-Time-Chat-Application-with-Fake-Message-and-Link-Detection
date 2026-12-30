/**
 * Phone numbers are stored in one canonical form so that
 * "+91 98765-43210", "+919876543210" and "00919876543210" are the same account.
 *
 *   normalizePhone("")           -> ""    (no phone)
 *   normalizePhone("abc")        -> null  (invalid)
 *   normalizePhone("+91 98765 43210") -> "+919876543210"
 */
const normalizePhone = (raw) => {
  if (raw === undefined || raw === null) return "";

  let value = String(raw).trim();
  if (!value) return "";

  value = value.replace(/[\s().-]/g, "");

  if (value.startsWith("00")) value = `+${value.slice(2)}`;

  return /^\+?\d{7,15}$/.test(value) ? value : null;
};

// the last 10 digits - lets "98765 43210" find "+919876543210"
const phoneTail = (phone) => {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
};

module.exports = { normalizePhone, phoneTail };
