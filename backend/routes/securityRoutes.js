const express = require("express");

const { scan } = require("../controllers/securityController");
const protect = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/scan", protect, scan);

module.exports = router;
