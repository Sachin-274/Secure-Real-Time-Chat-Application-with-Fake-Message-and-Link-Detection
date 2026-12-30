const express = require("express");
const http = require("http");
const cors = require("cors");
const dotenv = require("dotenv");
const path = require("path");

const { Server } = require("socket.io");

dotenv.config();

const connectDB = require("./config/db");

const authRoutes = require("./routes/authRoutes");
const userRoutes = require("./routes/userRoutes");
const messageRoutes = require("./routes/messageRoutes");
const groupRoutes = require("./routes/groupRoutes");
const scheduleRoutes = require("./routes/scheduleRoutes");
const securityRoutes = require("./routes/securityRoutes");
const lockRoutes = require("./routes/lockRoutes");
const fileRoutes = require("./routes/fileRoutes");

const { startScheduler } = require("./services/messageScheduler");
const { normalizeExistingPhones } = require("./services/migrations");

const initializeSocket = require("./socket/socket");

const app = express();

const server = http.createServer(app);

const PORT = process.env.PORT || 5000;

const CLIENT_URL =
  process.env.CLIENT_URL || "http://localhost:5173";

const io = new Server(server, {
  cors: {
    origin: CLIENT_URL,
    methods: ["GET", "POST", "PUT", "DELETE"],
    credentials: true
  }
});

app.use(
  cors({
    origin: CLIENT_URL,
    credentials: true
  })
);

app.use(express.json());

// profile photos + voice notes
app.use(
  "/uploads",
  express.static(path.join(__dirname, "uploads"), {
    maxAge: "7d",
    setHeaders: (res) => {
      // keep other origins (the Vite dev server) allowed to display them
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("X-Content-Type-Options", "nosniff");
    }
  })
);

// controllers use this to push real-time events
app.set("io", io);

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Real-Time Chat API is running"
  });
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/groups", groupRoutes);
app.use("/api/schedule", scheduleRoutes);
app.use("/api/security", securityRoutes);
app.use("/api/lock", lockRoutes);
app.use("/api/files", fileRoutes);

initializeSocket(io);

const startServer = async () => {
  try {
    await connectDB();

    await normalizeExistingPhones().catch((error) =>
      console.error("Phone migration skipped:", error.message)
    );

    startScheduler(io);

    server.listen(PORT, () => {
      console.log(
        `Server running on http://localhost:${PORT}`
      );
    });

  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
};

startServer();