const express = require("express");

const lock = require("../controllers/lockController");
const protect = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect);

router.get("/status", lock.getStatus);
router.put("/settings", lock.updateSettings);
router.post("/verify-password", lock.verifyPassword);

router.post("/webauthn/register-options", lock.registerOptions);
router.post("/webauthn/register", lock.registerCredential);
router.post("/webauthn/auth-options", lock.authOptions);
router.post("/webauthn/verify", lock.verifyCredential);
router.post("/webauthn/:id/remove", lock.removeCredential);

module.exports = router;
