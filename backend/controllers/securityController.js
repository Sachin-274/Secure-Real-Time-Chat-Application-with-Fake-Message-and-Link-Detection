const { scanText } = require("../services/linkScanner");

// POST /api/security/scan  { text }
// Lets the composer warn the sender *before* a message is sent.
exports.scan = async (req, res) => {
  try {
    const { text } = req.body;

    if (typeof text !== "string" || text.length > 5000) {
      return res.status(400).json({ message: "Invalid text" });
    }

    res.json(await scanText(text));
  } catch (error) {
    res.status(500).json({ message: "Scan failed" });
  }
};
