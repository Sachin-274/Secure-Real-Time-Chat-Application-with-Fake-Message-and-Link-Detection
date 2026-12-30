import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useNavigate } from "react-router-dom";

import UserList from "../components/UserList";
import GroupList from "../components/GroupList";
import ChatWindow from "../components/ChatWindow";
import GroupInfoPanel from "../components/GroupInfoPanel";
import CreateGroupModal from "../components/CreateGroupModal";
import JoinGroupModal from "../components/JoinGroupModal";
import ProfileModal from "../components/ProfileModal";
import CallOverlay from "../components/CallOverlay";
import GroupCallOverlay from "../components/GroupCallOverlay";
import { IncomingGroupCall } from "../components/GroupCallBanner";
import LockScreen from "../components/LockScreen";
import LockSettingsModal from "../components/LockSettingsModal";
import AvatarFill from "../components/AvatarFill";
import LinkWarningDialog from "../components/LinkWarningDialog";

import api from "../services/api";
import socket from "../services/socket";
import useCall from "../services/useCall";
import useGroupCall from "../services/useGroupCall";
import useChatLock from "../services/useChatLock";
import useTheme from "../services/useTheme";
import useOutbox from "../services/useOutbox";
import { errMsg } from "../utils/format";

function Chat() {
  const navigate = useNavigate();

  const [currentUser, setCurrentUser] = useState(null);

  // "chats" (people) | "groups"
  const [tab, setTab] = useState("chats");

  // { type: "user", user } | { type: "group", groupId }
  const [chat, setChat] = useState(null);

  const [groups, setGroups] = useState([]);
  const [showInfo, setShowInfo] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showLockSettings, setShowLockSettings] = useState(false);
  const [toasts, setToasts] = useState([]);

  // Module 5: popups for risky links that people send me
  const [riskQueue, setRiskQueue] = useState([]);
  const warnedRef = useRef(new Set());

  const chatRef = useRef(null);

  // Module 1: voice / video calls
  const calls = useCall();
  const callNotice = calls.notice;

  // group voice / video calls
  const groupCalls = useGroupCall();
  const groupCallNotice = groupCalls.notice;

  // unlock with password / biometrics / face
  const lock = useChatLock(currentUser?.id);

  const theme = useTheme();

  useEffect(() => {
    chatRef.current = chat;
  }, [chat]);

  // ---------------- helpers ----------------

  const pushToast = useCallback((text, groupId = null) => {
    const id = `${Date.now()}-${Math.random()}`;

    setToasts((previous) => [
      ...previous,
      { id, text, groupId },
    ]);

    setTimeout(() => {
      setToasts((previous) =>
        previous.filter((toast) => toast.id !== id)
      );
    }, 7000);
  }, []);

  useEffect(() => {
    if (callNotice) pushToast(`📞 ${callNotice}`);
  }, [callNotice, pushToast]);

  useEffect(() => {
    if (groupCallNotice) pushToast(`📞 ${groupCallNotice}`);
  }, [groupCallNotice, pushToast]);

  const callBusy = !!calls.call || !!groupCalls.call;

  const startDirectCall = useCallback(
    (peer, type) => {
      if (groupCalls.call) {
        pushToast("Leave your group call before starting another call");
        return;
      }
      calls.startCall(peer, type);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groupCalls.call, calls.startCall, pushToast]
  );

  const startGroupCall = useCallback(
    (group, type) => {
      if (callBusy) {
        pushToast("Finish your current call first");
        return;
      }
      groupCalls.start(group, type);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [callBusy, groupCalls.start, pushToast]
  );

  const joinGroupCall = useCallback(
    (summary) => {
      if (callBusy) {
        pushToast("Finish your current call first");
        return;
      }
      groupCalls.join(summary);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [callBusy, groupCalls.join, pushToast]
  );

  // Module 4: messages written without internet (max 5 per day)
  const outbox = useOutbox(currentUser?.id, {
    onSent: (item, message) =>
      window.dispatchEvent(
        new CustomEvent("outbox:sent", {
          detail: { item, message },
        })
      ),
    onFailed: (item, reason) =>
      pushToast(
        `⚠️ Your saved message to ${
          item.targetName || "a chat"
        } couldn't be sent: ${reason}`
      ),
    onFlushed: (count) =>
      pushToast(
        `✅ ${count} saved message${
          count === 1 ? " was" : "s were"
        } sent`
      ),
  });

  const upsertGroup = useCallback((group) => {
    setGroups((previous) => {
      const exists = previous.some(
        (item) => item._id === group._id
      );

      if (exists) {
        return previous.map((item) =>
          item._id === group._id
            ? { ...item, ...group }
            : item
        );
      }

      return [
        { unread: 0, lastMessage: null, ...group },
        ...previous,
      ];
    });
  }, []);

  const openGroup = useCallback((groupId) => {
    setTab("groups");
    setChat({ type: "group", groupId });
    setShowInfo(false);
  }, []);

  const markGroupRead = useCallback((groupId) => {
    setGroups((previous) =>
      previous.map((group) =>
        group._id === groupId
          ? { ...group, unread: 0 }
          : group
      )
    );

    api.put(`/groups/${groupId}/read`).catch(() => {});
  }, []);

  const joinWithCode = useCallback(
    async (code) => {
      const response = await api.post(
        `/groups/join/${code}`
      );

      const { group, alreadyMember } = response.data;

      upsertGroup(group);
      openGroup(group._id);

      pushToast(
        alreadyMember
          ? `You're already in “${group.name}”`
          : `You joined “${group.name}”`
      );

      return group;
    },
    [openGroup, pushToast, upsertGroup]
  );

  const logout = useCallback(() => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");

    socket.disconnect();

    navigate("/login");
  }, [navigate]);

  // Module 2: merge new profile data into state + storage
  const applyProfile = useCallback((changes) => {
    setCurrentUser((previous) => {
      const next = { ...previous, ...changes };
      localStorage.setItem("user", JSON.stringify(next));
      return next;
    });
  }, []);

  // ---------------- auth + connect ----------------

  useEffect(() => {
    const token = localStorage.getItem("token");
    const storedUser = localStorage.getItem("user");

    if (!token || !storedUser) {
      navigate("/login");
      return;
    }

    setCurrentUser(JSON.parse(storedUser));

    if (!socket.connected) {
      socket.connect();
    }
  }, [navigate]);

  // ---------------- groups: load + realtime ----------------

  useEffect(() => {
    if (!currentUser) return;

    const me = currentUser.id;

    const loadGroups = async () => {
      try {
        const response = await api.get("/groups");
        setGroups(response.data);
      } catch (error) {
        console.error("Groups error:", error);
      }

      // opened through an invite link
      const pending = localStorage.getItem("pendingInvite");

      if (pending) {
        localStorage.removeItem("pendingInvite");

        try {
          await joinWithCode(pending);
        } catch (error) {
          pushToast(errMsg(error, "Could not join group"));
        }
      }
    };

    loadGroups();

    // fresh profile (photo, about, birthday...) from the server
    api
      .get("/users/me")
      .then((response) => applyProfile(response.data))
      .catch(() => {});

    // Module 3: who has a birthday today / soon?
    api
      .get("/schedule/birthdays")
      .then((response) => {
        response.data
          .filter((person) => person.days <= 3)
          .forEach((person) =>
            pushToast(
              person.days === 0
                ? `🎂 It's ${person.name}'s birthday today!`
                : `🎈 ${person.name}'s birthday is ${
                    person.days === 1
                      ? "tomorrow"
                      : `in ${person.days} days`
                  }`
            )
          );
      })
      .catch(() => {});

    // someone else changed their name / photo
    const onProfileUpdated = (payload) => {
      const current = chatRef.current;

      if (
        current?.type === "user" &&
        String(current.user._id) === String(payload.userId)
      ) {
        setChat({
          type: "user",
          user: {
            ...current.user,
            name: payload.name,
            profileImage: payload.profileImage,
            about: payload.about,
            birthday: payload.birthday,
          },
        });
      }
    };

    const onBirthdayToday = ({ userId, name }) => {
      if (String(userId) !== String(me)) {
        pushToast(`🎂 It's ${name}'s birthday today - send your wishes!`);
      }
    };

    socket.on("profileUpdated", onProfileUpdated);
    socket.on("birthdayToday", onBirthdayToday);

    const onGroupAdded = (group) => {
      upsertGroup(group);
      pushToast(`You were added to “${group.name}”`, group._id);
    };

    const onGroupUpdated = (group) => upsertGroup(group);

    const onGroupRemoved = ({ groupId, reason }) => {
      setGroups((previous) =>
        previous.filter((group) => group._id !== groupId)
      );

      const current = chatRef.current;

      if (
        current?.type === "group" &&
        current.groupId === groupId
      ) {
        setChat(null);
        setShowInfo(false);
      }

      if (reason === "removed") {
        pushToast("You were removed from a group");
      } else if (reason === "deleted") {
        pushToast("A group you were in was deleted");
      }
    };

    // Module 5: a message with a risky link just arrived -> popup
    const warnAbout = (message) => {
      if (
        !message ||
        message.isDeleted ||
        !message.linkScan?.length ||
        !message.securityStatus ||
        message.securityStatus === "safe"
      ) {
        return;
      }

      const senderId = String(
        message.sender?._id || message.sender
      );

      if (senderId === String(me)) return;

      if (warnedRef.current.has(message._id)) return;
      warnedRef.current.add(message._id);

      setRiskQueue((previous) => [
        ...previous,
        {
          id: message._id,
          senderName: message.sender?.name || "Someone",
          groupId: message.group ? String(message.group) : null,
          text: message.text,
          status: message.securityStatus,
          links: message.linkScan,
        },
      ]);
    };

    // an edit can add a risky link to an old message
    const warnAboutEdit = (message) => {
      if (message?.isEdited) warnAbout(message);
    };

    const onGroupMessage = (message) => {
      warnAbout(message);

      const groupId = String(message.group);
      const current = chatRef.current;

      const open =
        current?.type === "group" &&
        current.groupId === groupId;

      const senderId = message.sender?._id || message.sender;
      const mine = String(senderId) === String(me);

      setGroups((previous) => {
        const index = previous.findIndex(
          (group) => group._id === groupId
        );

        if (index === -1) return previous;

        const group = previous[index];

        const updated = {
          ...group,
          lastMessage: {
            text:
              message.messageType === "image"
                ? `🖼️ ${message.text || "Photo"}`
                : message.messageType === "file"
                ? `📎 ${message.text || message.attachment?.originalName || "File"}`
                : message.text ||
                  (message.messageType === "voice"
                    ? "🎤 Voice message"
                    : ""),
            isDeleted: message.isDeleted,
            messageType: message.messageType,
            senderName: message.sender?.name || "",
            createdAt: message.createdAt,
          },
          unread:
            open || mine || message.messageType === "system"
              ? group.unread
              : (group.unread || 0) + 1,
        };

        return [
          updated,
          ...previous.filter((_, i) => i !== index),
        ];
      });
    };

    // admins: someone joined / asked for earlier chat
    const onHistoryRequested = (payload) => {
      pushToast(
        payload.reason === "joined"
          ? `${payload.userName} joined “${payload.groupName}” — choose whether to share the earlier chat`
          : `${payload.userName} asked to see the earlier chat in “${payload.groupName}”`,
        payload.groupId
      );
    };

    // member: an admin changed what I can see
    const onHistoryUpdated = ({ groupId, mode }) => {
      if (mode && mode !== "none") {
        pushToast(
          "📖 An admin shared the earlier chat with you",
          groupId
        );
      }
    };

    const onConnectError = (error) => {
      if (/token|authorized|found/i.test(error.message)) {
        logout();
      }
    };

    socket.on("groupAdded", onGroupAdded);
    socket.on("groupUpdated", onGroupUpdated);
    socket.on("groupRemoved", onGroupRemoved);
    socket.on("groupMessage", onGroupMessage);
    socket.on("newMessage", warnAbout);
    socket.on("messageUpdated", warnAboutEdit);
    socket.on("historyRequested", onHistoryRequested);
    socket.on("historyUpdated", onHistoryUpdated);
    socket.on("connect_error", onConnectError);

    return () => {
      socket.off("groupAdded", onGroupAdded);
      socket.off("groupUpdated", onGroupUpdated);
      socket.off("groupRemoved", onGroupRemoved);
      socket.off("groupMessage", onGroupMessage);
      socket.off("newMessage", warnAbout);
      socket.off("messageUpdated", warnAboutEdit);
      socket.off("historyRequested", onHistoryRequested);
      socket.off("historyUpdated", onHistoryUpdated);
      socket.off("connect_error", onConnectError);
      socket.off("profileUpdated", onProfileUpdated);
      socket.off("birthdayToday", onBirthdayToday);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentUser?.id,
    joinWithCode,
    logout,
    pushToast,
    upsertGroup,
  ]);

  // ---------------- derived ----------------

  const selectedGroup = useMemo(
    () =>
      chat?.type === "group"
        ? groups.find((g) => g._id === chat.groupId) || null
        : null,
    [chat, groups]
  );

  const totalUnread = useMemo(
    () =>
      groups.reduce((sum, g) => sum + (g.unread || 0), 0),
    [groups]
  );

  const pendingRequests = useMemo(
    () =>
      groups.reduce(
        (sum, g) => sum + (g.pendingHistoryCount || 0),
        0
      ),
    [groups]
  );

  if (!currentUser || !lock.ready) {
    return (
      <div className="loading">
        <div className="loader" />
      </div>
    );
  }

  const incomingGroupCall = callBusy
    ? null
    : Object.values(groupCalls.active).find(
        (summary) => !groupCalls.dismissed[summary.callId]
      );

  const activeGroupCall = selectedGroup
    ? groupCalls.active[selectedGroup._id]
    : null;

  const windowKey =
    chat?.type === "user"
      ? `user-${chat.user._id}`
      : selectedGroup
      ? `group-${selectedGroup._id}`
      : "none";

  return (
    <div
      className={`chat-app ${chat ? "chat-open" : ""} ${
        lock.locked ? "is-locked" : ""
      }`}
    >
      <aside className="sidebar" inert={lock.locked}>
        <div className="profile">
          <div
            className="profile-avatar clickable"
            title="Edit profile"
            onClick={() => setShowProfile(true)}
          >
            <AvatarFill user={currentUser} />

            <span className="profile-online" />
          </div>

          <div
            className="profile-info clickable"
            title="Edit profile"
            onClick={() => setShowProfile(true)}
          >
            <h3>{currentUser.name}</h3>

            <p>{currentUser.about || "🟢 Available"}</p>
          </div>

          <div className="profile-actions">
            <button
              className="icon-btn"
              onClick={theme.toggle}
              title={theme.dark ? "Light mode" : "Dark mode"}
              aria-label="Toggle dark mode"
            >
              {theme.dark ? "☀️" : "🌙"}
            </button>

            <button
              className="icon-btn"
              onClick={() =>
                lock.settings.enabled
                  ? lock.lock()
                  : setShowLockSettings(true)
              }
              title={
                lock.settings.enabled
                  ? "Lock chats now"
                  : "Set up chat lock"
              }
              aria-label="Chat lock"
            >
              🔒
            </button>

            {lock.settings.enabled && (
              <button
                className="icon-btn"
                onClick={() => setShowLockSettings(true)}
                title="Chat lock settings"
                aria-label="Chat lock settings"
              >
                ⚙️
              </button>
            )}

            <button
              className="logout-btn"
              onClick={logout}
              title="Logout"
              aria-label="Log out"
            >
              ⎋
            </button>
          </div>
        </div>

        <div className="sidebar-tabs">
          <button
            className={tab === "chats" ? "active" : ""}
            onClick={() => setTab("chats")}
          >
            💬 Chats
          </button>

          <button
            className={tab === "groups" ? "active" : ""}
            onClick={() => setTab("groups")}
          >
            👥 Groups
            {totalUnread > 0 && (
              <span className="tab-badge">{totalUnread}</span>
            )}
            {totalUnread === 0 && pendingRequests > 0 && (
              <span className="tab-badge warn">
                {pendingRequests}
              </span>
            )}
          </button>
        </div>

        {tab === "chats" ? (
          <UserList
            selectedUser={
              chat?.type === "user" ? chat.user : null
            }
            setSelectedUser={(user) => {
              setChat({ type: "user", user });
              setShowInfo(false);
            }}
          />
        ) : (
          <GroupList
            groups={groups}
            selectedId={selectedGroup?._id}
            onSelect={(group) => openGroup(group._id)}
            onCreate={() => setShowCreate(true)}
            onJoin={() => setShowJoin(true)}
          />
        )}
      </aside>

      <main className="chat-area" inert={lock.locked}>
        <ChatWindow
          key={windowKey}
          mode={chat?.type === "group" ? "group" : "user"}
          target={
            chat?.type === "user"
              ? chat.user
              : selectedGroup
          }
          currentUser={currentUser}
          onOpenInfo={() => setShowInfo(true)}
          onGroupRead={markGroupRead}
          onCall={startDirectCall}
          outbox={outbox}
          onGroupCall={startGroupCall}
          onJoinGroupCall={joinGroupCall}
          groupCallSummary={activeGroupCall}
          callBusy={callBusy}
          inThisCall={
            !!selectedGroup &&
            groupCalls.call?.groupId === selectedGroup._id
          }
          onBack={() => {
            setChat(null);
            setShowInfo(false);
          }}
        />

        {showInfo && selectedGroup && (
          <GroupInfoPanel
            group={selectedGroup}
            currentUser={currentUser}
            onClose={() => setShowInfo(false)}
            onChanged={upsertGroup}
            onNotify={pushToast}
          />
        )}
      </main>

      {showCreate && (
        <CreateGroupModal
          onClose={() => setShowCreate(false)}
          onCreated={(group) => {
            upsertGroup(group);
            openGroup(group._id);
            setShowCreate(false);
          }}
        />
      )}

      {riskQueue[0] && !lock.locked && (
        <LinkWarningDialog
          key={riskQueue[0].id}
          mode="receive"
          status={riskQueue[0].status}
          links={riskQueue[0].links}
          senderName={riskQueue[0].senderName}
          where={
            riskQueue[0].groupId
              ? `“${
                  groups.find((g) => g._id === riskQueue[0].groupId)
                    ?.name || "a group"
                }”`
              : ""
          }
          preview={riskQueue[0].text}
          more={riskQueue.length - 1}
          onCancel={() =>
            setRiskQueue((previous) => previous.slice(1))
          }
        />
      )}

      {showProfile && (
        <ProfileModal
          user={currentUser}
          onClose={() => setShowProfile(false)}
          onUpdated={applyProfile}
        />
      )}

      {lock.locked && (
        <LockScreen
          user={currentUser}
          biometrics={lock.settings.biometrics}
          onUnlock={lock.unlock}
          onLogout={logout}
        />
      )}

      {showLockSettings && (
        <LockSettingsModal
          user={currentUser}
          lock={lock}
          onClose={() => setShowLockSettings(false)}
        />
      )}

      {incomingGroupCall && (
        <IncomingGroupCall
          key={incomingGroupCall.callId}
          summary={incomingGroupCall}
          onJoin={joinGroupCall}
          onDismiss={groupCalls.dismiss}
        />
      )}

      {groupCalls.call && (
        <GroupCallOverlay
          call={groupCalls.call}
          group={groups.find((g) => g._id === groupCalls.call.groupId)}
          currentUser={currentUser}
          localStream={groupCalls.localStream}
          peers={groupCalls.peers}
          muted={groupCalls.muted}
          camOff={groupCalls.camOff}
          locked={lock.locked}
          onLeave={groupCalls.leave}
          onToggleMute={groupCalls.toggleMute}
          onToggleCamera={groupCalls.toggleCamera}
        />
      )}

      {calls.call && (
        <CallOverlay
          call={calls.call}
          currentUser={currentUser}
          localStream={calls.localStream}
          remoteStream={calls.remoteStream}
          muted={calls.muted}
          camOff={calls.camOff}
          onAccept={calls.accept}
          onReject={calls.reject}
          onEnd={calls.end}
          onToggleMute={calls.toggleMute}
          onToggleCamera={calls.toggleCamera}
          locked={lock.locked}
        />
      )}

      {showJoin && (
        <JoinGroupModal
          onClose={() => setShowJoin(false)}
          onJoin={async (code) => {
            await joinWithCode(code);
            setShowJoin(false);
          }}
        />
      )}

      <div className="toast-stack">
        {(lock.locked ? [] : toasts).map((toast) => (
          <div
            key={toast.id}
            className={`toast ${toast.groupId ? "clickable" : ""}`}
            onClick={() => {
              if (toast.groupId) {
                openGroup(toast.groupId);
                setShowInfo(true);
              }
              setToasts((previous) =>
                previous.filter((t) => t.id !== toast.id)
              );
            }}
          >
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}

export default Chat;
