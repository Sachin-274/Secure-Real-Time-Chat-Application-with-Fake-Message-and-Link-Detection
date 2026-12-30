// Shared presence state so controllers can ask "is this user online?"
// A user can have several sockets (multiple tabs / devices).

const onlineUsers = new Map(); // userId -> Set<socketId>

const addSocket = (userId, socketId) => {
  const key = userId.toString();
  if (!onlineUsers.has(key)) {
    onlineUsers.set(key, new Set());
  }
  onlineUsers.get(key).add(socketId);
  return onlineUsers.get(key).size;
};

// returns how many sockets the user still has
const removeSocket = (userId, socketId) => {
  const key = userId.toString();
  const sockets = onlineUsers.get(key);
  if (!sockets) return 0;
  sockets.delete(socketId);
  if (sockets.size === 0) {
    onlineUsers.delete(key);
    return 0;
  }
  return sockets.size;
};

const isOnline = (userId) =>
  onlineUsers.has(userId.toString());

module.exports = {
  addSocket,
  removeSocket,
  isOnline
};
