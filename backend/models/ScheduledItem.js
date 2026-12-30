const mongoose = require("mongoose");

/**
 * Module 3 - something the user wants delivered later:
 *   message  -> plain scheduled text
 *   birthday -> birthday wish (can repeat every year)
 *   meeting  -> meeting invite (+ automatic reminder before it starts)
 */
const scheduledItemSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },

    // exactly one of these is set
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      default: null
    },

    kind: {
      type: String,
      enum: ["message", "birthday", "meeting"],
      required: true
    },

    text: { type: String, default: "", maxlength: 1000 },

    // when the message goes out
    sendAt: { type: Date, required: true, index: true },

    // birthday: send again every year on the same day
    repeatYearly: { type: Boolean, default: false },

    meeting: {
      title: { type: String, default: "" },
      startsAt: { type: Date, default: null },
      link: { type: String, default: "" },
      location: { type: String, default: "" },
      remindMinutes: { type: Number, default: 0 }
    },

    reminderSent: { type: Boolean, default: false },

    status: {
      type: String,
      enum: ["pending", "sent", "cancelled", "failed"],
      default: "pending",
      index: true
    },

    sentAt: { type: Date, default: null },
    error: { type: String, default: "" }
  },
  { timestamps: true }
);

module.exports = mongoose.model(
  "ScheduledItem",
  scheduledItemSchema
);
