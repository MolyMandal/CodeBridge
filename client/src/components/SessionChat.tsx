
"use client";

import { useEffect, useRef, useState } from "react";
import { connectSocket } from "@/lib/socket";
import { supabase } from "@/lib/supabase";
import type { Socket } from "socket.io-client";

interface ChatMessage {
  id: string;
  session_id: string;
  sender_id: string;
  content: string;
  created_at: string;
}

interface SystemMessage {
  id: string;
  sessionId: string;
  type: "participant_joined" | "participant_left";
  content: string;
  created_at: string;
}

type ChatItem = ChatMessage | SystemMessage;

function isSystemMessage(item: ChatItem): item is SystemMessage {
  return "sessionId" in item;
}

interface SessionChatProps {
  sessionId: string;
}

interface SessionEndedEvent {
  sessionId: string;
  reason?: string;
  message?: string;
  endedAt?: string;
}

export default function SessionChat({ sessionId }: SessionChatProps) {
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [message, setMessage] = useState("");
  const [userId, setUserId] = useState("");
  const [userRole, setUserRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [chatConnected, setChatConnected] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);

  const [participantStatus, setParticipantStatus] = useState<
    "unknown" | "online" | "offline"
  >("unknown");

  const socketRef = useRef<Socket | null>(null);
  const systemMessageCounter = useRef(0);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);

  // Prevent sending messages or rejoining after expiry.
  const sessionEndedRef = useRef(false);

  const participantName =
    userRole === "mentor"
      ? "Student"
      : userRole === "student"
        ? "Mentor"
        : "Other participant";

  // ==========================================
  // HANDLE SESSION END
  // ==========================================

  const handleSessionEnded = (
    data?: SessionEndedEvent
  ) => {
    if (data?.sessionId && data.sessionId !== sessionId) return;

    if (sessionEndedRef.current) return;

    console.log("Chat session ended:", sessionId);

    sessionEndedRef.current = true;

    setSessionEnded(true);
    setMessage("");
    setParticipantStatus("unknown");
    setError("");

    // Existing messages remain visible.
    // Only the ability to send new messages is disabled.
  };

  // ==========================================
  // INITIALIZE CHAT AND SOCKET
  // ==========================================

  useEffect(() => {
    let mounted = true;
    let currentSocket: Socket | null = null;

    let cleanupSocketListeners: (() => void) | null = null;

    sessionEndedRef.current = false;

    setSessionEnded(false);
    setMessages([]);
    setMessage("");
    setError("");
    setLoading(true);
    setChatConnected(false);
    setParticipantStatus("unknown");

    const initializeChat = async () => {
      try {
        // Get authenticated user.
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();

        if (userError) throw userError;

        if (!user) {
          throw new Error("Please log in to use the chat.");
        }

        if (!mounted) return;

        setUserId(user.id);

        // Get user's role.
        const { data: profile, error: profileError } =
          await supabase
            .from("profiles")
            .select("role")
            .eq("id", user.id)
            .maybeSingle();

        if (profileError) throw profileError;

        if (!mounted) return;

        setUserRole(profile?.role || "");

        // Connect to authenticated shared socket.
        const socket = await connectSocket();

        if (!mounted) return;

        currentSocket = socket;
        socketRef.current = socket;

        setChatConnected(socket.connected);
        // ==========================================
        // LOAD CHAT HISTORY
        // ==========================================

        const loadChatHistory = () => {
          if (!mounted) return;

          socket.emit(
            "chat:history",
            sessionId,
            (historyResponse: {
              success: boolean;
              message?: string;
              messages?: ChatMessage[];
            }) => {
              if (!mounted) return;

              if (historyResponse.success) {
                const history = historyResponse.messages || [];

                setMessages((previous) => {
                  const combined: ChatItem[] = [
                    ...history,
                    ...previous,
                  ];

                  const unique = new Map<string, ChatItem>();

                  combined.forEach((item) => {
                    const key = isSystemMessage(item)
                      ? item.id
                      : `chat-${item.id}`;

                    unique.set(key, item);
                  });

                  return [...unique.values()].sort(
                    (a, b) =>
                      new Date(a.created_at).getTime() -
                      new Date(b.created_at).getTime()
                  );
                });

                setError("");
              } else {
                console.error(
                  "Chat history error:",
                  historyResponse.message
                );

                setError(
                  historyResponse.message ||
                    "Unable to load chat history."
                );
              }

              setLoading(false);
            }
          );
        };

        // ==========================================
        // JOIN SESSION
        // ==========================================

        const joinCurrentSession = () => {
          if (
            !mounted ||
            !socket.connected ||
            sessionEndedRef.current
          ) {
            return;
          }

          socket.emit(
            "session:join",
            sessionId,
            (response: {
              success: boolean;
              message?: string;
              status?: string;
            }) => {
              if (!mounted) return;

              if (!response.success) {
                console.warn(
                  "Chat session join rejected:",
                  response.message
                );

                // Session has already ended.
                if (
                  response.status === "ended" ||
                  response.message?.toLowerCase().includes("already ended") ||
                  response.message?.toLowerCase().includes("not active")
                ) {
                  handleSessionEnded({
                    sessionId,
                    message: response.message,
                  });

                  // An ended session cannot be rejoined, but authorized
                  // participants can still retrieve its saved chat history.
                  loadChatHistory();
                } else {
                  setError(
                    response.message || "Unable to join session."
                  );
                }

                setLoading(false);
                return;
              }

              console.log("Chat successfully joined session.");

              setError("");

              // Load history after successful authorization.
              loadChatHistory();
            }
          );
        };

        // ==========================================
        // RECEIVE CHAT MESSAGES
        // ==========================================

        const handleReceive = (newMessage: ChatMessage) => {
          if (
            !mounted ||
            newMessage.session_id !== sessionId
          ) {
            return;
          }

          // Ignore new incoming chat messages after expiry.
          if (sessionEndedRef.current) return;

          setMessages((previous) => {
            const alreadyExists = previous.some(
              (item) =>
                !isSystemMessage(item) &&
                item.id === newMessage.id
            );

            if (alreadyExists) return previous;

            return [...previous, newMessage].sort(
              (a, b) =>
                new Date(a.created_at).getTime() -
                new Date(b.created_at).getTime()
            );
          });
        };

        // ==========================================
        // RECEIVE JOIN / LEAVE NOTIFICATIONS
        // ==========================================

        const handleSystemMessage = (
          data: Omit<SystemMessage, "id">
        ) => {
          if (!mounted || data.sessionId !== sessionId) return;

          console.log("System message received:", data);

          if (data.type === "participant_joined") {
            setParticipantStatus("online");
          }

          if (data.type === "participant_left") {
            setParticipantStatus("offline");
          }

          const newSystemMessage: SystemMessage = {
            ...data,
            id: `system-${Date.now()}-${systemMessageCounter.current++}`,
          };

          setMessages((previous) => [
            ...previous,
            newSystemMessage,
          ]);
        };

        // ==========================================
        // SESSION ENDED EVENT
        // ==========================================

        const handleEndedEvent = (
          data: SessionEndedEvent
        ) => {
          if (data.sessionId !== sessionId) return;

          handleSessionEnded(data);
        };

        // ==========================================
        // SOCKET CONNECTION EVENTS
        // ==========================================

        const handleConnect = () => {
          if (!mounted) return;

          console.log("Chat socket connected.");

          setChatConnected(true);
          setParticipantStatus("unknown");

          // Never rejoin an ended session.
          if (sessionEndedRef.current) return;

          setError("");

          // Rejoin and reload history after reconnection.
          joinCurrentSession();
        };

        const handleDisconnect = (reason: string) => {
          if (!mounted) return;

          console.log("Chat socket disconnected:", reason);

          setChatConnected(false);
          setParticipantStatus("unknown");
        };

        // ==========================================
        // REGISTER SOCKET LISTENERS
        // ==========================================

        socket.on("chat:receive", handleReceive);
        socket.on("system:message", handleSystemMessage);
        socket.on("session:ended", handleEndedEvent);
        socket.on("connect", handleConnect);
        socket.on("disconnect", handleDisconnect);

        // Exact listener references for cleanup.
        cleanupSocketListeners = () => {
          socket.off("chat:receive", handleReceive);
          socket.off("system:message", handleSystemMessage);
          socket.off("session:ended", handleEndedEvent);
          socket.off("connect", handleConnect);
          socket.off("disconnect", handleDisconnect);
        };

        // Initial join.
        if (socket.connected) {
          joinCurrentSession();
        }
      } catch (err) {
        if (!mounted) return;

        console.error("Chat initialization error:", err);

        setError(
          err instanceof Error
            ? err.message
            : "Unable to connect to chat."
        );

        setChatConnected(false);
        setLoading(false);
      }
    };

    initializeChat();

    // ==========================================
    // CLEANUP
    // ==========================================

    return () => {
      mounted = false;

      cleanupSocketListeners?.();

      socketRef.current = null;
    };
  }, [sessionId]);

  // ==========================================
  // AUTO SCROLL TO LATEST MESSAGE
  // ==========================================

  useEffect(() => {
    const container = messagesContainerRef.current;

    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages]);

  // ==========================================
  // SEND MESSAGE
  // ==========================================

  const sendMessage = () => {
    const cleanMessage = message.trim();
    const socket = socketRef.current;

    if (
      !cleanMessage ||
      !socket?.connected ||
      sessionEndedRef.current
    ) {
      return;
    }

    setError("");

    socket.emit(
      "chat:send",
      {
        sessionId,
        content: cleanMessage,
      },
      (response: {
        success: boolean;
        message: string;
        status?: string;
      }) => {
        if (sessionEndedRef.current) return;

        if (response.success) {
          setMessage("");
        } else {
          setError(
            response.message || "Unable to send message."
          );

          if (
            response.status === "ended" ||
            response.message?.toLowerCase().includes("already ended") ||
            response.message?.toLowerCase().includes("not active")
          ) {
            handleSessionEnded({
              sessionId,
              message: response.message,
            });
          }
        }
      }
    );
  };

  // ==========================================
  // FORMAT MESSAGE TIME
  // ==========================================

  const formatTime = (date: string) => {
    return new Date(date).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // ==========================================
  // PARTICIPANT STATUS LABEL
  // ==========================================

  const participantLabel = sessionEnded
    ? "Session ended"
    : participantStatus === "online"
      ? `${participantName} Online`
      : participantStatus === "offline"
        ? `${participantName} Offline`
        : `${participantName} Status Unknown`;

  const inputDisabled =
    sessionEnded || loading || !chatConnected;

  // ==========================================
  // UI
  // ==========================================

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#171717] text-white">

      {/* Chat Header */}
      <div className="shrink-0 border-b border-neutral-700 bg-[#262626] px-3 py-3 sm:px-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">
              Session Chat
            </h2>

            <p className="mt-1 text-xs text-neutral-400">
              Private CodeBridge conversation
            </p>
          </div>

          <div className="flex flex-col items-end gap-2">

            {/* Own chat connection */}
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  chatConnected && !sessionEnded
                    ? "bg-green-500"
                    : "bg-red-500"
                }`}
              />

              <span className="text-xs text-neutral-400">
                {sessionEnded
                  ? "Session Ended"
                  : chatConnected
                    ? "Chat Connected"
                    : "Chat Disconnected"}
              </span>
            </div>

            {/* Other participant presence */}
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  sessionEnded
                    ? "bg-red-500"
                    : participantStatus === "online"
                      ? "bg-green-500"
                      : participantStatus === "offline"
                        ? "bg-red-500"
                        : "bg-yellow-500"
                }`}
              />

              <span className="text-xs text-neutral-400">
                {participantLabel}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Messages Area */}
      <div
        ref={messagesContainerRef}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain p-3 sm:p-4"
      >
        {loading && (
          <p className="text-center text-sm text-neutral-400">
            Loading messages...
          </p>
        )}

        {!loading && messages.length === 0 && (
          <div className="flex flex-1 items-center justify-center">
            <p className="text-center text-sm text-neutral-500">
              {sessionEnded
                ? "No previous messages are available."
                : "No messages yet. Start the conversation!"}
            </p>
          </div>
        )}

        {messages.map((item) => {
          // System notification
          if (isSystemMessage(item)) {
            return (
              <div
                key={item.id}
                className="flex justify-center py-1"
              >
                <div className="flex max-w-[95%] items-center gap-2 rounded-full border border-neutral-700 bg-[#292929] px-3 py-2">
                  <span className="text-orange-400">
                    {item.type === "participant_joined"
                      ? "●"
                      : "○"}
                  </span>

                  <span className="text-xs text-neutral-300">
                    {item.content}
                  </span>

                  <span className="text-[10px] text-neutral-500">
                    {formatTime(item.created_at)}
                  </span>
                </div>
              </div>
            );
          }

          // Regular chat message
          const isMine = item.sender_id === userId;

          return (
            <div
              key={item.id}
              className={`flex py-1 ${
                isMine ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`max-w-[85%] rounded-xl px-3 py-2 ${
                  isMine
                    ? "bg-orange-600 text-white"
                    : "bg-[#303030] text-neutral-100"
                }`}
              >
                <p className="break-words text-sm">
                  {item.content}
                </p>

                <p className="mt-1 text-right text-[10px] opacity-70">
                  {formatTime(item.created_at)}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Error Message */}
      {error && (
        <div className="max-h-16 shrink-0 overflow-y-auto border-t border-red-500/20 bg-red-500/10 px-3 py-2">
          <p className="text-xs text-red-400">
            {error}
          </p>
        </div>
      )}

      {/* Session Ended Notice */}
      {sessionEnded && (
        <div className="shrink-0 border-t border-red-500/30 bg-red-500/10 px-3 py-2">
          <p className="text-xs font-medium text-red-400">
            This session has ended. You can view existing messages, but cannot send new messages.
          </p>
        </div>
      )}

      {/* Message Input */}
      <div className="flex shrink-0 gap-2 border-t border-neutral-700 bg-[#262626] p-3">
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              sendMessage();
            }
          }}
          disabled={inputDisabled}
          placeholder={
            sessionEnded
              ? "Session has ended"
              : "Type your message..."
          }
          className="min-w-0 flex-1 rounded-lg border border-neutral-600 bg-[#171717] px-3 py-2.5 text-sm text-white outline-none focus:border-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
        />

        <button
          onClick={sendMessage}
          disabled={
            !message.trim() ||
            inputDisabled
          }
          className="rounded-lg bg-orange-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Send
        </button>
      </div>
    </div>
  );
}
