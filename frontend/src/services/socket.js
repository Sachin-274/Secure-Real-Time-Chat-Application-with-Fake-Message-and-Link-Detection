import { io } from "socket.io-client";

// The token is read on every (re)connect, so a fresh login just works.
// The connection is opened from the Chat page, after login.
const socket = io("http://localhost:5000", {
  autoConnect: false,
  auth: (callback) =>
    callback({ token: localStorage.getItem("token") }),
});

export default socket;
