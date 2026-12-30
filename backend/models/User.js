const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },

    password: {
      type: String,
      required: true
    },

    profileImage: {
      type: String,
      default: ""
    },

    about: {
      type: String,
      default: "",
      trim: true,
      maxlength: 200
    },

    phone: {
      type: String,
      default: "",
      trim: true,
      maxlength: 25
    },

    // stored as UTC midnight of the chosen calendar date
    birthday: {
      type: Date,
      default: null
    },

    // last year the automatic birthday announcement was made
    birthdayWishYear: {
      type: Number,
      default: 0
    },

    // Module 1 - password reset (never sent to clients)
    resetCodeHash: { type: String, select: false, default: "" },
    resetExpires: { type: Date, select: false, default: null },
    resetAttempts: { type: Number, select: false, default: 0 },
    resetRequestedAt: { type: Date, select: false, default: null },

    // tokens issued before this moment stop working
    passwordChangedAt: { type: Date, select: false, default: null },

    // Chat lock - unlock with password / biometrics (WebAuthn).
    // Never returned unless a controller asks for it explicitly.
    chatLock: {
      type: new mongoose.Schema(
        {
          enabled: { type: Boolean, default: false },

          // 0 = ask only when the app is opened
          autoLockMinutes: {
            type: Number,
            default: 5,
            min: 0,
            max: 240
          },

          // fingerprint / Face ID / Windows Hello keys (public part only)
          credentials: [
            {
              _id: false,
              id: { type: String, required: true },
              publicKey: { type: String, required: true },
              alg: { type: Number, required: true },
              counter: { type: Number, default: 0 },
              name: { type: String, default: "This device" },
              createdAt: { type: Date, default: Date.now }
            }
          ]
        },
        { _id: false }
      ),
      select: false,
      default: undefined
    },

    isOnline: {
      type: Boolean,
      default: false
    },

    lastSeen: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

// Module 2 - one account per phone number (accounts without a phone are ignored)
userSchema.index(
  { phone: 1 },
  {
    unique: true,
    partialFilterExpression: { phone: { $gt: "" } }
  }
);

const User = mongoose.model("User", userSchema);

User.on("index", (error) => {
  if (error) {
    console.error(
      "User index warning (duplicate phone numbers in the database?):",
      error.message
    );
  }
});

module.exports = User;