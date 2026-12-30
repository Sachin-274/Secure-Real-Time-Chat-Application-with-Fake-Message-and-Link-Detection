/**
 * Module 4 - "offline messages".
 * While a device has no internet it can queue at most OFFLINE_DAILY_LIMIT
 * text messages per day. They are sent automatically when the connection
 * returns. The device enforces the limit while offline; the server enforces
 * it again here so clearing browser storage can't be used to get around it.
 */
const Message = require("../models/Message");

const OFFLINE_DAILY_LIMIT = 5;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[\w-]{8,64}$/;

// the device's local date can differ from the server's UTC date by one day
const plausibleDay = (day) => {
  const t = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(t)) return false;

  const today = new Date();
  const todayUtc = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate()
  );

  return Math.abs(t - todayUtc) <= 86400000;
};

/**
 * Looks at { clientId, offlineDay } in the request body.
 *
 * returns one of
 *   { error: { status, body } }       -> send this response
 *   { duplicate: <Message doc> }      -> already stored, return it again
 *   { clientId, offlineDay }          -> go ahead (both may be undefined)
 */
const checkOffline = async (req) => {
  const clientId =
    typeof req.body.clientId === "string" &&
    ID_RE.test(req.body.clientId)
      ? req.body.clientId
      : undefined;

  if (clientId) {
    const duplicate = await Message.findOne({
      sender: req.user._id,
      clientId
    });

    if (duplicate) return { duplicate };
  }

  const rawDay = req.body.offlineDay;

  if (rawDay === undefined || rawDay === null || rawDay === "") {
    return { clientId };
  }

  if (typeof rawDay !== "string" || !DAY_RE.test(rawDay) || !plausibleDay(rawDay)) {
    return {
      error: {
        status: 400,
        body: { message: "Invalid offline date" }
      }
    };
  }

  const used = await Message.countDocuments({
    sender: req.user._id,
    offlineDay: rawDay
  });

  if (used >= OFFLINE_DAILY_LIMIT) {
    return {
      error: {
        status: 429,
        body: {
          message: `Offline limit reached - only ${OFFLINE_DAILY_LIMIT} messages per day can be sent without internet`
        }
      }
    };
  }

  return { clientId, offlineDay: rawDay };
};

module.exports = { checkOffline, OFFLINE_DAILY_LIMIT };
