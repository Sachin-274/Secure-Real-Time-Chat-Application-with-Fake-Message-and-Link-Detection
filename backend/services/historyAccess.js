/**
 * HISTORY ACCESS MODULE
 * ---------------------
 * Decides which part of a group's chat a member may read.
 *
 * Rule of thumb:
 *   member can read a message  <=>  message.createdAt >= member.historyFrom
 *
 * By default historyFrom === joinedAt, so a newcomer only sees messages sent
 * after they joined. A group admin can move that boundary backwards
 * ("share previous chat") or forwards again ("revoke") at any time.
 */

const Message = require("../models/Message");

const DAY = 24 * 60 * 60 * 1000;

const findMember = (group, userId) =>
  group.members.find(
    (m) =>
      (m.user._id || m.user).toString() ===
      userId.toString()
  );

const isAdmin = (group, userId) => {
  const member = findMember(group, userId);
  return !!member && member.role === "admin";
};

/**
 * Turn an admin's choice into a concrete { historyFrom, mode }.
 *   { mode: "none" }             -> nothing before joinedAt
 *   { mode: "all" }              -> everything since the group was created
 *   { mode: "days", days: 7 }    -> last N days before joining
 *   { mode: "since", since: ISO }-> from a custom date
 * The window is always clamped between group creation and the join time,
 * so an admin can never expose messages that didn't exist yet.
 */
const resolveWindow = (group, member, choice = {}) => {
  const floor = new Date(group.createdAt).getTime();
  const ceil = new Date(member.joinedAt).getTime();

  let from;
  let mode;

  switch (choice.mode) {
    case "all":
      from = floor;
      mode = "all";
      break;

    case "days": {
      const days = Math.max(
        1,
        Math.min(3650, Number(choice.days) || 7)
      );
      from = ceil - days * DAY;
      mode = "since";
      break;
    }

    case "since": {
      const parsed = new Date(choice.since).getTime();
      if (Number.isNaN(parsed)) {
        throw new Error("Invalid date");
      }
      from = parsed;
      mode = "since";
      break;
    }

    case "none":
    default:
      from = ceil;
      mode = "none";
  }

  from = Math.min(Math.max(from, floor), ceil);

  // "since" that lands on the very beginning is really "all"
  if (mode === "since" && from <= floor) mode = "all";

  return { historyFrom: new Date(from), mode };
};

/**
 * Admin action: open (or close) the history window for a member.
 * Mutates the group document; caller saves it.
 */
const grantHistory = (group, targetUserId, adminId, choice) => {
  const member = findMember(group, targetUserId);
  if (!member) throw new Error("Member not found");

  const { historyFrom, mode } = resolveWindow(
    group,
    member,
    choice
  );

  member.historyFrom = historyFrom;
  member.historyAccess = {
    mode,
    grantedBy: mode === "none" ? null : adminId,
    grantedAt: mode === "none" ? null : new Date()
  };
  member.historyPending = false;

  return member;
};

/**
 * Called when a NEW member joins (invite link or added by admin without an
 * explicit choice). Applies the group's default policy.
 * Returns true when an admin still needs to decide.
 */
const applyJoinPolicy = (group, member) => {
  member.historyFrom = member.joinedAt;
  member.historyAccess = {
    mode: "none",
    grantedBy: null,
    grantedAt: null
  };
  member.historyPending = false;

  if (group.historyPolicy === "always") {
    const { historyFrom } = resolveWindow(
      group,
      member,
      { mode: "all" }
    );
    member.historyFrom = historyFrom;
    member.historyAccess = {
      mode: "all",
      grantedBy: null, // automatic, granted by group policy
      grantedAt: new Date()
    };
    return false;
  }

  if (group.historyPolicy === "ask") {
    member.historyPending = true;
    return true;
  }

  return false; // "never"
};

// Mongo filter for the messages this member may read
const visibleFilter = (group, member) => ({
  group: group._id,
  isScheduled: { $ne: true },
  createdAt: { $gte: member.historyFrom }
});

// How many messages sit before the member's window
const countHidden = (group, member) =>
  Message.countDocuments({
    group: group._id,
    createdAt: { $lt: member.historyFrom }
  });

// How many messages a proposed window would reveal (for the admin preview)
const previewWindow = async (group, member, choice) => {
  const { historyFrom } = resolveWindow(
    group,
    member,
    choice
  );

  const count = await Message.countDocuments({
    group: group._id,
    createdAt: {
      $gte: historyFrom,
      $lt: member.historyFrom
    }
  });

  return { historyFrom, count };
};

/**
 * A reply preview can quote a message the viewer isn't allowed to read.
 * Mask it per-viewer so history can't leak through quotes.
 */
const maskForViewer = (message, member) => {
  const obj = message.toObject
    ? message.toObject()
    : { ...message };

  if (
    obj.replyTo &&
    obj.replyTo.createdAt &&
    new Date(obj.replyTo.createdAt) <
      new Date(member.historyFrom)
  ) {
    obj.replyTo = {
      _id: obj.replyTo._id,
      hidden: true
    };
  }

  // group: show each member only whether THEY downloaded the image
  if (obj.attachment) {
    const me = (member.user._id || member.user).toString();
    const list = (obj.attachment.downloadedBy || []).map(String);

    obj.attachment = {
      ...obj.attachment,
      unlocked: list.includes(me),
      downloadedBy: undefined
    };
  }

  return obj;
};

module.exports = {
  findMember,
  isAdmin,
  resolveWindow,
  grantHistory,
  applyJoinPolicy,
  visibleFilter,
  countHidden,
  previewWindow,
  maskForViewer
};
