const mongoose = require("mongoose");

const ScheduledItem = require("../models/ScheduledItem");
const User = require("../models/User");
const Group = require("../models/Group");

const { findMember } = require("../services/historyAccess");

const ok = (id) => mongoose.isValidObjectId(id);

const parseDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

// POST /api/schedule
exports.createItem = async (req, res) => {
  try {
    const {
      kind,
      receiver,
      groupId,
      text,
      sendAt,
      repeatYearly,
      meeting
    } = req.body;

    if (!["message", "birthday", "meeting"].includes(kind)) {
      return res.status(400).json({ message: "Unknown type" });
    }

    // ---- who is it for ----
    let receiverId = null;
    let group = null;

    if (groupId) {
      if (!ok(groupId)) {
        return res.status(404).json({ message: "Group not found" });
      }
      group = await Group.findById(groupId);
      const member = group && findMember(group, req.user._id);
      if (!member) {
        return res
          .status(403)
          .json({ message: "You are not in this group" });
      }
    } else if (receiver && ok(receiver)) {
      const exists = await User.exists({ _id: receiver });
      if (!exists) {
        return res.status(404).json({ message: "User not found" });
      }
      receiverId = receiver;
    } else {
      return res
        .status(400)
        .json({ message: "Choose who to send it to" });
    }

    // ---- when ----
    const when = parseDate(sendAt);
    if (!when) {
      return res.status(400).json({ message: "Choose a valid time" });
    }

    // a minute of grace so "now" works
    if (when.getTime() < Date.now() - 60000) {
      return res
        .status(400)
        .json({ message: "That time is already in the past" });
    }

    if (when.getTime() > Date.now() + 366 * 24 * 3600 * 1000) {
      return res.status(400).json({
        message: "You can schedule up to one year ahead"
      });
    }

    const cleanText = String(text || "").trim().slice(0, 1000);

    const data = {
      owner: req.user._id,
      receiver: receiverId,
      group: group ? group._id : null,
      kind,
      text: cleanText,
      sendAt: when
    };

    if (kind === "meeting") {
      const title = String(meeting?.title || "").trim().slice(0, 100);
      const startsAt = parseDate(meeting?.startsAt);

      if (!title) {
        return res
          .status(400)
          .json({ message: "Give the meeting a title" });
      }
      if (!startsAt || startsAt.getTime() < Date.now()) {
        return res.status(400).json({
          message: "Meeting start time must be in the future"
        });
      }

      let link = String(meeting?.link || "").trim();
      if (link && !/^https?:\/\//i.test(link)) {
        link = `https://${link}`;
      }

      const remind = Math.max(
        0,
        Math.min(Number(meeting?.remindMinutes) || 0, 1440)
      );

      data.meeting = {
        title,
        startsAt,
        link: link.slice(0, 500),
        location: String(meeting?.location || "")
          .trim()
          .slice(0, 120),
        remindMinutes: remind
      };
    } else if (!cleanText) {
      return res
        .status(400)
        .json({ message: "Message cannot be empty" });
    }

    data.repeatYearly = kind === "birthday" && !!repeatYearly;

    const item = await ScheduledItem.create(data);

    res.status(201).json(item);
  } catch (error) {
    res.status(500).json({
      message: "Unable to schedule",
      error: error.message
    });
  }
};

// GET /api/schedule?receiver=..|groupId=..
exports.listItems = async (req, res) => {
  try {
    const filter = { owner: req.user._id };

    if (req.query.groupId && ok(req.query.groupId)) {
      filter.group = req.query.groupId;
    } else if (req.query.receiver && ok(req.query.receiver)) {
      filter.receiver = req.query.receiver;
    }

    const items = await ScheduledItem.find({
      ...filter,
      $or: [
        { status: "pending" },
        {
          status: { $in: ["sent", "failed"] },
          updatedAt: {
            $gte: new Date(Date.now() - 3 * 24 * 3600 * 1000)
          }
        }
      ]
    })
      .sort({ sendAt: 1 })
      .limit(50);

    res.json(items);
  } catch (error) {
    res.status(500).json({ message: "Unable to load schedule" });
  }
};

// DELETE /api/schedule/:id  (cancel)
exports.cancelItem = async (req, res) => {
  try {
    if (!ok(req.params.id)) {
      return res.status(404).json({ message: "Not found" });
    }

    const item = await ScheduledItem.findOne({
      _id: req.params.id,
      owner: req.user._id
    });

    if (!item) {
      return res.status(404).json({ message: "Not found" });
    }

    item.status = "cancelled";
    await item.save();

    res.json({ message: "Cancelled" });
  } catch (error) {
    res.status(500).json({ message: "Unable to cancel" });
  }
};

// GET /api/schedule/birthdays  -> today + next 30 days
exports.upcomingBirthdays = async (req, res) => {
  try {
    const users = await User.find({
      birthday: { $ne: null },
      _id: { $ne: req.user._id }
    }).select("name profileImage birthday");

    const now = new Date();
    const start = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    );

    const list = users
      .map((user) => {
        const b = user.birthday;
        let next = new Date(
          start.getFullYear(),
          b.getUTCMonth(),
          b.getUTCDate()
        );
        if (next < start) {
          next = new Date(
            start.getFullYear() + 1,
            b.getUTCMonth(),
            b.getUTCDate()
          );
        }
        const days = Math.round((next - start) / 86400000);
        return {
          _id: user._id,
          name: user.name,
          profileImage: user.profileImage,
          date: next.toISOString().slice(0, 10),
          days
        };
      })
      .filter((u) => u.days <= 30)
      .sort((a, b) => a.days - b.days);

    res.json(list);
  } catch (error) {
    res.status(500).json({ message: "Unable to load birthdays" });
  }
};
