const express = require("express");

const s = require("../controllers/scheduleController");
const protect = require("../middleware/authMiddleware");

const router = express.Router();

router.use(protect);

router.get("/birthdays", s.upcomingBirthdays);
router.get("/", s.listItems);
router.post("/", s.createItem);
router.delete("/:id", s.cancelItem);

module.exports = router;
