const cron = require("node-cron");

const ScheduledItem = require("../models/ScheduledItem");
const Message = require("../models/Message");
const User = require("../models/User");
const Group = require("../models/Group");

const { isOnline } = require("../socket/presence");
const { scanText } = require("./linkScanner");
const {
  maskForViewer,
  findMember
} = require("./historyAccess");
const {
  populateMessage,
  emitToUsers,
  broadcastToGroup,
  postSystemMessage,
  idOf
} = require("./realtime");

const fmtWhen = (date) =>
  new Date(date).toLocaleString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });

/**
 * Create + push one message on behalf of `senderId`.
 * Returns false when it can't be delivered any more (left the group, ...).
 */
const deliver = async (io, item, { text, type, meta }) => {
  const scan = await scanText(text, meta?.link);

  const base = {
    sender: item.owner,
    text,
    messageType: type,
    meta: meta || null,
    linkScan: scan.links,
    securityStatus: scan.status
  };

  if (item.group) {
    const group = await Group.findById(item.group);
    const member = group && findMember(group, item.owner);
    if (!member) return false;
    if (group.onlyAdminsCanPost && member.role !== "admin") {
      return false;
    }

    const created = await Message.create({ ...base, group: group._id });
    const populated = await populateMessage(
      Message.findById(created._id)
    );
    broadcastToGroup(io, group, "groupMessage", populated);
    return true;
  }

  const created = await Message.create({
    ...base,
    receiver: item.receiver,
    isDelivered: isOnline(item.receiver)
  });
  const populated = await populateMessage(
    Message.findById(created._id)
  );
  emitToUsers(
    io,
    [item.receiver, item.owner],
    "newMessage",
    populated
  );
  return true;
};

const contentFor = (item) => {
  if (item.kind === "meeting") {
    return {
      text: item.text || `📅 ${item.meeting.title}`,
      type: "meeting",
      meta: {
        title: item.meeting.title,
        startsAt: item.meeting.startsAt,
        link: item.meeting.link,
        location: item.meeting.location
      }
    };
  }

  if (item.kind === "birthday") {
    return { text: item.text, type: "birthday", meta: null };
  }

  return { text: item.text, type: "text", meta: null };
};

const sendDue = async (io) => {
  const now = new Date();

  const due = await ScheduledItem.find({
    status: "pending",
    sendAt: { $lte: now }
  }).limit(100);

  for (const item of due) {
    try {
      const ok = await deliver(io, item, contentFor(item));

      if (!ok) {
        item.status = "failed";
        item.error = "Chat is no longer available";
      } else if (item.kind === "birthday" && item.repeatYearly) {
        // same day next year, and stay pending
        const next = new Date(item.sendAt);
        next.setFullYear(next.getFullYear() + 1);
        item.sendAt = next;
        item.sentAt = now;
      } else {
        item.status = "sent";
        item.sentAt = now;
      }

      await item.save();

      io.to(idOf(item.owner)).emit("scheduleUpdated", {
        id: item._id,
        status: item.status,
        kind: item.kind
      });
    } catch (error) {
      console.error("Scheduled send failed:", error.message);
      item.status = "failed";
      item.error = error.message;
      await item.save().catch(() => {});
    }
  }
};

// "Meeting starts in 15 minutes" - goes to the chat and pings the organiser
const sendReminders = async (io) => {
  const now = new Date();

  const candidates = await ScheduledItem.find({
    kind: "meeting",
    status: "sent",
    reminderSent: false,
    "meeting.remindMinutes": { $gt: 0 },
    "meeting.startsAt": { $gt: now }
  });

  for (const item of candidates) {
    const remindAt = new Date(
      item.meeting.startsAt.getTime() -
        item.meeting.remindMinutes * 60000
    );

    if (remindAt > now) continue;

    try {
      const minutes = Math.max(
        1,
        Math.round((item.meeting.startsAt - now) / 60000)
      );

      await deliver(io, item, {
        text: `⏰ Reminder: “${item.meeting.title}” starts in ${minutes} min`,
        type: "meeting",
        meta: {
          title: item.meeting.title,
          startsAt: item.meeting.startsAt,
          link: item.meeting.link,
          location: item.meeting.location,
          reminder: true
        }
      });

      item.reminderSent = true;
      await item.save();
    } catch (error) {
      console.error("Reminder failed:", error.message);
      item.reminderSent = true;
      await item.save().catch(() => {});
    }
  }
};

/**
 * Automatic birthday announcements: once a year per user, every
 * group they belong to gets a note and everyone online gets a toast.
 */
const announceBirthdays = async (io) => {
  const today = new Date();
  const month = today.getMonth() + 1;
  const day = today.getDate();
  const year = today.getFullYear();

  const users = await User.find({
    birthday: { $ne: null },
    birthdayWishYear: { $ne: year },
    $expr: {
      $and: [
        { $eq: [{ $month: "$birthday" }, month] },
        { $eq: [{ $dayOfMonth: "$birthday" }, day] }
      ]
    }
  }).select("name birthday");

  for (const user of users) {
    user.birthdayWishYear = year;
    await user.save();

    const groups = await Group.find({ "members.user": user._id });

    for (const group of groups) {
      try {
        await postSystemMessage(
          io,
          group,
          user._id,
          `🎂 Today is ${user.name}'s birthday - send your wishes!`
        );
      } catch (error) {
        console.error("Birthday post failed:", error.message);
      }
    }

    io.emit("birthdayToday", {
      userId: user._id,
      name: user.name
    });
  }
};

const startScheduler = (io) => {
  const tick = async () => {
    try {
      await sendDue(io);
      await sendReminders(io);
    } catch (error) {
      console.error("Scheduler error:", error.message);
    }
  };

  const daily = async () => {
    try {
      await announceBirthdays(io);
    } catch (error) {
      console.error("Birthday job error:", error.message);
    }
  };

  cron.schedule("* * * * *", tick);
  cron.schedule("*/30 * * * *", daily);

  tick();
  daily();

  console.log("Scheduler started (messages, meetings, birthdays)");
};

module.exports = { startScheduler, fmtWhen };
