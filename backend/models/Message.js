const mongoose = require("mongoose");

const messageSchema = new mongoose.Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    // Direct message target (empty for group messages)
    receiver: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null
    },

    // Group message target (empty for direct messages)
    group: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      default: null,
      index: true
    },

    text: {
      type: String,
      default: ""
    },

    messageType: {
      type: String,
      enum: [
        "text",
        "image",
        "file",
        "voice",
        "avatar",
        "system",
        "birthday",
        "meeting",
        "call"
      ],
      default: "text"
    },

    mediaUrl: {
      type: String,
      default: ""
    },

    // files / images sent in the chat. storedName never leaves the server.
    attachment: {
      originalName: { type: String },
      size: { type: Number },
      mime: { type: String },
      kind: {
        type: String,
        enum: ["image", "video", "audio", "file"]
      },

      // tiny blurred thumbnail shown until the receiver downloads the image
      preview: { type: String, default: "" },

      // people who downloaded it - images stay blurred for everyone else
      downloadedBy: [
        { type: mongoose.Schema.Types.ObjectId, ref: "User" }
      ],

      storedName: { type: String, select: false }
    },

    replyTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      default: null
    },

    reactions: [
      {
        _id: false,
        user: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User"
        },
        emoji: String
      }
    ],

    isEdited: {
      type: Boolean,
      default: false
    },

    isDeleted: {
      type: Boolean,
      default: false
    },

    isDelivered: {
      type: Boolean,
      default: false
    },

    isRead: {
      type: Boolean,
      default: false
    },

    scheduledFor: {
      type: Date,
      default: null
    },

    isScheduled: {
      type: Boolean,
      default: false
    },

    // voice notes / call logs: length in seconds
    duration: {
      type: Number,
      default: 0
    },

    // birthday + meeting cards: { title, startsAt, link, location, note }
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },

    // Module 4 - result of the automatic link scan
    linkScan: [
      {
        _id: false,
        url: String,
        status: String,
        score: Number,
        reasons: [String]
      }
    ],

    // Module 4 - messages written without internet and sent later.
    // clientId makes a retry safe (the same message is never stored twice);
    // offlineDay is the calendar day (device time) the message was written.
    clientId: {
      type: String,
      maxlength: 64
    },

    offlineDay: {
      type: String,
      default: undefined,
      maxlength: 10
    },

    securityStatus: {
      type: String,
      enum: [
        "safe",
        "suspicious",
        "blocked"
      ],
      default: "safe"
    }
  },
  {
    timestamps: true
  }
);

messageSchema.index({ group: 1, createdAt: 1 });

// retries with the same clientId must not create a second message
messageSchema.index(
  { sender: 1, clientId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientId: { $type: "string" } }
  }
);

// counting "offline messages today" per sender
messageSchema.index(
  { sender: 1, offlineDay: 1 },
  { partialFilterExpression: { offlineDay: { $type: "string" } } }
);

// A message must belong to a DM or to a group
messageSchema.pre("validate", function (next) {
  if (!this.receiver && !this.group) {
    return next(
      new Error(
        "Message needs a receiver or a group"
      )
    );
  }
  next();
});

module.exports =
  mongoose.model(
    "Message",
    messageSchema
  );
