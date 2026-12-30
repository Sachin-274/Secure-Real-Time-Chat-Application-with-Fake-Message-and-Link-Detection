const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const User = require("../models/User");
const { sendMail } = require("../services/mailer");
const { normalizePhone, phoneTail } = require("../utils/phone");

const createToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET, {
    expiresIn: "7d"
  });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const RESET_MINUTES = 10;
const RESET_MAX_ATTEMPTS = 5;
const RESET_COOLDOWN_MS = 60 * 1000;

const RESET_FIELDS =
  "+resetCodeHash +resetExpires +resetAttempts +resetRequestedAt +passwordChangedAt";

// compared when no account exists, so "no such user" takes as long as "wrong password"
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

const shapeUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  profileImage: user.profileImage,
  about: user.about
});

/**
 * Module 2 - find an account by e-mail OR phone number.
 * Phone: exact match first, then (only if unambiguous) by the last 10 digits,
 * so "98765 43210" finds an account saved as "+919876543210".
 */
const findByIdentifier = async (identifier, extraSelect = "") => {
  const value = String(identifier || "").trim();
  if (!value) return null;

  const query = (filter) => {
    const q = User.findOne(filter);
    return extraSelect ? q.select(extraSelect) : q;
  };

  if (value.includes("@")) {
    return query({ email: value.toLowerCase() });
  }

  const phone = normalizePhone(value);
  if (!phone) return null;

  const exact = await query({ phone });
  if (exact) return exact;

  const tail = phoneTail(phone);
  if (!tail) return null;

  const matches = await User.find({
    phone: new RegExp(`${tail}$`)
  })
    .select(extraSelect || "")
    .limit(2);

  return matches.length === 1 ? matches[0] : null;
};

// ---------------- REGISTER ----------------

exports.register = async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        message: "Name, email and password are required"
      });
    }

    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({
        message: "Password must contain at least 6 characters"
      });
    }

    const cleanEmail = String(email).trim().toLowerCase();

    if (!EMAIL_RE.test(cleanEmail)) {
      return res
        .status(400)
        .json({ message: "Enter a valid email address" });
    }

    const cleanPhone = normalizePhone(phone);

    if (cleanPhone === null) {
      return res.status(400).json({
        message:
          "Enter a valid phone number (7-15 digits, e.g. +91 98765 43210)"
      });
    }

    if (await User.exists({ email: cleanEmail })) {
      return res
        .status(400)
        .json({ message: "User already exists" });
    }

    if (cleanPhone && (await User.exists({ phone: cleanPhone }))) {
      return res.status(400).json({
        message: "This phone number is already registered"
      });
    }

    const user = await User.create({
      name: String(name).trim(),
      email: cleanEmail,
      phone: cleanPhone,
      password: await bcrypt.hash(password, 10)
    });

    res.status(201).json({
      message: "Registration successful",
      token: createToken(user._id),
      user: shapeUser(user)
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({
        message: "This email or phone number is already registered"
      });
    }

    console.error(error);

    res.status(500).json({
      message: "Registration failed",
      error: error.message
    });
  }
};

// ---------------- LOGIN (email or phone) ----------------

exports.login = async (req, res) => {
  try {
    // "identifier" is the new field; "email" keeps old clients working
    const identifier = req.body.identifier ?? req.body.email;
    const { password } = req.body;

    if (!identifier || typeof password !== "string") {
      return res.status(400).json({
        message: "Enter your email or phone number and password"
      });
    }

    const user = await findByIdentifier(identifier);

    const valid = await bcrypt.compare(
      password,
      user ? user.password : DUMMY_HASH
    );

    if (!user || !valid) {
      return res.status(401).json({
        message: "Invalid email/phone or password"
      });
    }

    user.isOnline = true;
    user.lastSeen = null;

    await user.save();

    res.json({
      message: "Login successful",
      token: createToken(user._id),
      user: { ...shapeUser(user), isOnline: user.isOnline }
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      message: "Login failed",
      error: error.message
    });
  }
};

// ---------------- FORGOT / RESET PASSWORD ----------------

const hashCode = (userId, code) =>
  crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(`${userId}:${code}`)
    .digest("hex");

const SENT =
  "If an account matches, a 6-digit reset code has been sent to its email address.";

// POST /api/auth/forgot-password  { identifier }   (email or phone)
exports.forgotPassword = async (req, res) => {
  try {
    const user = await findByIdentifier(
      req.body.identifier,
      RESET_FIELDS
    );

    // The answer is always the same, so nobody can use this form to
    // find out which e-mails / phone numbers have an account.
    if (!user) return res.json({ message: SENT });

    if (
      user.resetRequestedAt &&
      Date.now() - user.resetRequestedAt.getTime() < RESET_COOLDOWN_MS
    ) {
      return res.json({ message: SENT });
    }

    const code = String(crypto.randomInt(100000, 1000000));

    user.resetCodeHash = hashCode(user._id, code);
    user.resetExpires = new Date(
      Date.now() + RESET_MINUTES * 60 * 1000
    );
    user.resetAttempts = 0;
    user.resetRequestedAt = new Date();

    await user.save();

    try {
      await sendMail({
        to: user.email,
        subject: "Your ChatApp password reset code",
        text:
          `Hi ${user.name},\n\n` +
          `Your password reset code is: ${code}\n\n` +
          `It works for ${RESET_MINUTES} minutes. ` +
          `If you didn't ask for it, you can ignore this e-mail - your password stays the same.`,
        html:
          `<p>Hi ${String(user.name).replace(/[<>&]/g, "")},</p>` +
          `<p>Your password reset code is:</p>` +
          `<p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p>` +
          `<p>It works for ${RESET_MINUTES} minutes. If you didn't ask for it, ignore this e-mail.</p>`
      });
    } catch (mailError) {
      console.error("Reset e-mail failed:", mailError.message);
    }

    res.json({ message: SENT });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Unable to start password reset" });
  }
};

// POST /api/auth/reset-password  { identifier, code, password }
exports.resetPassword = async (req, res) => {
  try {
    const { identifier, code, password } = req.body;

    if (typeof password !== "string" || password.length < 6) {
      return res.status(400).json({
        message: "Password must contain at least 6 characters"
      });
    }

    const BAD = {
      message: "That code is wrong or has expired. Request a new one."
    };

    const user = await findByIdentifier(identifier, RESET_FIELDS);

    if (
      !user ||
      !user.resetCodeHash ||
      !user.resetExpires ||
      user.resetExpires < new Date()
    ) {
      return res.status(400).json(BAD);
    }

    if (user.resetAttempts >= RESET_MAX_ATTEMPTS) {
      user.resetCodeHash = "";
      user.resetExpires = null;
      await user.save();

      return res.status(400).json({
        message: "Too many wrong attempts. Request a new code."
      });
    }

    const given = Buffer.from(
      hashCode(user._id, String(code || "").trim())
    );
    const expected = Buffer.from(user.resetCodeHash);

    const match =
      given.length === expected.length &&
      crypto.timingSafeEqual(given, expected);

    if (!match) {
      user.resetAttempts += 1;
      await user.save();

      return res.status(400).json({
        message: `That code is wrong. ${Math.max(
          0,
          RESET_MAX_ATTEMPTS - user.resetAttempts
        )} attempt(s) left.`
      });
    }

    user.password = await bcrypt.hash(password, 10);
    user.passwordChangedAt = new Date();
    user.resetCodeHash = "";
    user.resetExpires = null;
    user.resetAttempts = 0;

    await user.save();

    res.json({
      message: "Password changed. You can sign in with the new password."
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Unable to reset password" });
  }
};
