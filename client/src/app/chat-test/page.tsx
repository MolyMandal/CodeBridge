
"use client";

import { useEffect, useRef, useState } from "react";
import { connectSocket } from "@/lib/socket";
import type { Socket } from "socket.io-client";

const SESSION_ID = "a86edca4-8a65-42ff-af7b-334ec3f2fa71";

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

export default function ChatTestPage() {
  const [messages, setMessages] = useState<ChatItem[]>([]);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("Connecting...");
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const socketRef = useRef<Socket | null>(null);
  const cleanupRef = useRef<{
    handleReceive: (message: ChatMessage) => void;
    handleSystemMessage: (message: Omit<SystemMessage, "id">) => void;
  } | null>(null);

  const systemMessageCounter = useRef(0);

  useEffect(() => {
    let mounted = true;
    let currentSocket: Socket | null = null;

    const initializeChat = async () => {
      try {
        const socket = await connectSocket();

        if (!mounted) return;

        currentSocket = socket;
        socketRef.current = socket;

        const {
          data: { user },
        } = await (await import("@/lib/supabase")).supabase.auth.getUser();

        if (!mounted) return;

        if (user) setUserId(user.id);

        // Receive new chat messages.
        const handleReceive = (newMessage: ChatMessage) => {
          if (newMessage.session_id !== SESSION_ID) return;

          setMessages((previous) => {
            if (previous.some(
              (item) => !isSystemMessage(item) && item.id === newMessage.id
            )) {
              return previous;
            }

            return [...previous, newMessage].sort(
              (a, b) =>
                new Date(a.created_at).getTime() -
                new Date(b.created_at).getTime()
            );
          });
        };

        // Receive participant join/leave notifications.
        const handleSystemMessage = (
          data: Omit<SystemMessage, "id">
        ) => {
          if (data.sessionId !== SESSION_ID) return;

          console.log("System message received:", data.content);

          const newSystemMessage: SystemMessage = {
            ...data,
            id: `system-${Date.now()}-${systemMessageCounter.current++}`,
          };

          setMessages((previous) => [
            ...previous,
            newSystemMessage,
          ].sort(
            (a, b) =>
              new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime()
          ));
        };

        socket.on("chat:receive", handleReceive);
        socket.on("system:message", handleSystemMessage);

        cleanupRef.current = {
          handleReceive,
          handleSystemMessage,
        };

        // Join the authorized session.
        socket.emit(
          "session:join",
          SESSION_ID,
          (response: {
            success: boolean;
            message: string;
          }) => {
            if (!mounted) return;

            if (!response.success) {
              setStatus("Access denied");
              setError(response.message);
              setLoading(false);
              return;
            }

            setStatus("Connected · Chat Ready");

            // Load previous messages.
            socket.emit(
              "chat:history",
              SESSION_ID,
              (historyResponse: {
                success: boolean;
                message?: string;
                messages?: ChatMessage[];
              }) => {
                if (!mounted) return;

                if (historyResponse.success) {
                  const history = historyResponse.messages || [];

                  // Merge history with any live messages received
                  // while the history request was in progress.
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
                } else {
                  setError(
                    historyResponse.message || "Unable to load messages."
                  );
                }

                setLoading(false);
              }
            );
          }
        );
      } catch (err) {
        if (!mounted) return;

        setStatus("Connection failed");
        setError(
          err instanceof Error ? err.message : "Unable to connect."
        );
        setLoading(false);
      }
    };

    initializeChat();

    return () => {
      mounted = false;

      if (currentSocket && cleanupRef.current) {
        currentSocket.off(
          "chat:receive",
          cleanupRef.current.handleReceive
        );

        currentSocket.off(
          "system:message",
          cleanupRef.current.handleSystemMessage
        );
      }

      cleanupRef.current = null;
      socketRef.current = null;
    };
  }, []);

  const sendMessage = () => {
    const cleanMessage = message.trim();
    const socket = socketRef.current;

    if (!cleanMessage || !socket?.connected) return;

    setError("");

    socket.emit(
      "chat:send",
      {
        sessionId: SESSION_ID,
        content: cleanMessage,
      },
      (response: {
        success: boolean;
        message: string;
      }) => {
        if (response.success) {
          setMessage("");
        } else {
          setError(response.message);
        }
      }
    );
  };

  const formatTime = (date: string) => {
    return new Date(date).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <main className="min-h-screen bg-[#171717] p-5 text-white md:p-10">
      <div className="mx-auto max-w-3xl">

        {/* Page Header */}
        <div className="mb-6">
          <p className="text-sm font-medium text-orange-400">
            CODEBRIDGE WORKSPACE
          </p>

          <h1 className="mt-2 text-3xl font-bold">
            Chat System Test
          </h1>

          <p className="mt-2 text-sm text-neutral-400">
            Session-based mentor and student messaging
          </p>

          <p className="mt-3 text-xs text-neutral-400">
            {status}
          </p>
        </div>

        {/* Chat Container */}
        <div className="flex h-[600px] flex-col overflow-hidden rounded-xl border border-neutral-700 bg-[#202020]">

          {/* Chat Header */}
          <div className="border-b border-neutral-700 bg-[#262626] px-4 py-3">
            <h2 className="font-semibold">Session Chat</h2>

            <p className="mt-1 text-xs text-neutral-400">
              Private CodeBridge conversation
            </p>
          </div>

          {/* Messages */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4">

            {loading && (
              <p className="text-center text-sm text-neutral-400">
                Loading messages...
              </p>
            )}

            {!loading && messages.length === 0 && (
              <p className="mt-10 text-center text-sm text-neutral-500">
                No messages yet. Start the conversation!
              </p>
            )}

            {messages.map((item) => {

              // System notification
              if (isSystemMessage(item)) {
                return (
                  <div
                    key={item.id}
                    className="flex justify-center py-1"
                  >
                    <div className="flex max-w-[90%] items-center gap-2 rounded-full border border-neutral-700 bg-[#292929] px-4 py-2">

                      <span className="text-orange-400">
                        {item.type === "participant_joined" ? "●" : "○"}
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
                  className={`flex ${
                    isMine ? "justify-end" : "justify-start"
                  }`}
                >
                  <div
                    className={`max-w-[80%] rounded-xl px-4 py-3 ${
                      isMine
                        ? "bg-orange-600 text-white"
                        : "bg-[#303030] text-neutral-100"
                    }`}
                  >
                    <p className="break-words text-sm">
                      {item.content}
                    </p>

                    <p className="mt-2 text-right text-[10px] opacity-70">
                      {formatTime(item.created_at)}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Error Message */}
          {error && (
            <p className="px-4 py-2 text-sm text-red-400">
              {error}
            </p>
          )}

          {/* Message Input */}
          <div className="flex gap-2 border-t border-neutral-700 bg-[#262626] p-3">
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") sendMessage();
              }}
              placeholder="Type your message..."
              className="min-w-0 flex-1 rounded-lg border border-neutral-600 bg-[#171717] px-4 py-3 text-sm text-white outline-none focus:border-orange-500"
            />

            <button
              onClick={sendMessage}
              disabled={!message.trim() || loading}
              className="rounded-lg bg-orange-500 px-5 py-3 text-sm font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Send
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}
