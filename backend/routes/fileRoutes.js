const express = require("express");

const { serveFile } = require("../controllers/fileController");

const router = express.Router();

// short-lived signed links created by POST /api/messages/:id/file/access
router.get("/:token", serveFile);

module.exports = router;
