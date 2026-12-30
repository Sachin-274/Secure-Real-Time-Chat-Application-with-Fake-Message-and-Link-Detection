const mongoose = require("mongoose");
const crypto = require("crypto");

/**
 * Each member carries their own "history window".
 *
 *  historyFrom   -> earliest message this member is allowed to see.
 *                   Defaults to joinedAt (i.e. no previous chat).
 *  historyAccess -> audit trail: how the window was opened, by whom, when.
 *  historyPending-> true while an admin still has to decide (new joiner
 *                   under the "ask" policy, or the member asked for access).
 */
const memberSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    role: {
      type: String,
      enum: ["admin", "member"],
      default: "member"
    },

    joinedAt: {
      type: Date,
      default: Date.now
    },

    historyFrom: {
      type: Date,
      default: Date.now
    },

    historyAccess: {
      mode: {
        type: String,
        enum: ["none", "all", "since"],
        default: "none"
      },
      grantedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null
      },
      grantedAt: {
        type: Date,
        default: null
      }
    },

    historyPending: {
      type: Boolean,
      default: false
    },

    lastReadAt: {
      type: Date,
      default: Date.now
    }
  },
  { _id: false }
);

const groupSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60
    },

    description: {
      type: String,
      default: "",
      trim: true,
      maxlength: 250
    },

    emoji: {
      type: String,
      default: "👥"
    },

    color: {
      type: String,
      default: "#6366f1"
    },

    // Module 3 - group profile photo (public path under /uploads, or empty)
    photo: {
      type: String,
      default: ""
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true
    },

    members: [memberSchema],

    /**
     * What happens to the chat history when someone NEW joins:
     *   ask    -> joins with no history, admins get a prompt to decide
     *   always -> joins with the full history automatically
     *   never  -> joins with no history, no prompt
     */
    historyPolicy: {
      type: String,
      enum: ["ask", "always", "never"],
      default: "ask"
    },

    // Announcement mode: only admins can post
    onlyAdminsCanPost: {
      type: Boolean,
      default: false
    },

    inviteCode: {
      type: String,
      unique: true,
      index: true,
      default: () => crypto.randomBytes(5).toString("hex")
    }
  },
  { timestamps: true }
);

groupSchema.index({ "members.user": 1 });

module.exports = mongoose.model("Group", groupSchema);
