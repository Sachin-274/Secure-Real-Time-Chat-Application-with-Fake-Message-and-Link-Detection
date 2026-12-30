import {
  useEffect,
  useState,
} from "react";

import api from "../services/api";
import socket from "../services/socket";
import AvatarFill from "./AvatarFill";

function UserList({
  selectedUser,
  setSelectedUser,
}) {
  const [users, setUsers] =
    useState([]);

  const [search, setSearch] =
    useState("");

  useEffect(() => {
    const loadUsers =
      async () => {
        try {
          const response =
            await api.get(
              "/users"
            );

          setUsers(
            response.data
          );
        } catch (error) {
          console.error(
            "Users error:",
            error
          );
        }
      };

    loadUsers();
  }, []);

  useEffect(() => {
    const handleStatus = ({
      userId,
      isOnline,
      lastSeen,
    }) => {
      setUsers((previous) =>
        previous.map((user) =>
          user._id.toString() ===
          userId.toString()
            ? {
                ...user,
                isOnline,
                lastSeen,
              }
            : user
        )
      );
    };

    // Module 2: names / photos changed by their owners
    const handleProfile = ({
      userId,
      name,
      profileImage,
      about,
      birthday,
    }) => {
      setUsers((previous) =>
        previous.map((user) =>
          user._id.toString() === userId.toString()
            ? { ...user, name, profileImage, about, birthday }
            : user
        )
      );
    };

    socket.on(
      "userStatus",
      handleStatus
    );

    socket.on("profileUpdated", handleProfile);

    return () => {
      socket.off(
        "userStatus",
        handleStatus
      );

      socket.off("profileUpdated", handleProfile);
    };
  }, []);

  const filteredUsers =
    users.filter((user) =>
      user.name
        .toLowerCase()
        .includes(
          search.toLowerCase()
        )
    );

  return (
    <div className="user-list">

      <div className="sidebar-heading">
        <h2>Messages</h2>
        <span>
          {users.length}
        </span>
      </div>

      <div className="sidebar-search">
        <span>🔍</span>

        <input
          type="text"
          placeholder="Search people..."
          value={search}
          onChange={(e) =>
            setSearch(
              e.target.value
            )
          }
        />
      </div>

      <div className="users-scroll">
        {filteredUsers.length ===
        0 ? (
          <div className="no-users">
            <div>👥</div>
            <p>
              No users found
            </p>
          </div>
        ) : (
          filteredUsers.map(
            (user) => (
              <div
                key={user._id}
                className={`user-item ${
                  selectedUser?._id ===
                  user._id
                    ? "selected"
                    : ""
                }`}
                onClick={() =>
                  setSelectedUser(
                    user
                  )
                }
              >
                <div className="user-avatar">
                  <AvatarFill user={user} />

                  {user.isOnline && (
                    <span className="online-dot" />
                  )}
                </div>

                <div className="user-info">
                  <h3>
                    {user.name}
                  </h3>

                  <p>
                    {user.isOnline
                      ? "Online"
                      : "Offline"}
                  </p>
                </div>

                {user.isOnline && (
                  <span className="active-label">
                    Active
                  </span>
                )}
              </div>
            )
          )
        )}
      </div>
    </div>
  );
}

export default UserList;