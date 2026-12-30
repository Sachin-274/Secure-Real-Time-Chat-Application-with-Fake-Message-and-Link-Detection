const User = require("../models/User");
const { normalizePhone } = require("../utils/phone");

/**
 * Phone numbers saved by the earlier profile feature may contain spaces or
 * dashes. Rewrite them in the canonical form so phone login finds them.
 * Anything invalid or already used by someone else is left untouched.
 */
const normalizeExistingPhones = async () => {
  const users = await User.find({ phone: { $gt: "" } }).select(
    "phone"
  );

  let changed = 0;

  for (const user of users) {
    const clean = normalizePhone(user.phone);

    if (!clean || clean === user.phone) continue;

    const taken = await User.exists({
      phone: clean,
      _id: { $ne: user._id }
    });

    if (taken) continue;

    await User.updateOne(
      { _id: user._id },
      { $set: { phone: clean } }
    );

    changed += 1;
  }

  if (changed) {
    console.log(`Normalized ${changed} saved phone number(s)`);
  }
};

module.exports = { normalizeExistingPhones };
