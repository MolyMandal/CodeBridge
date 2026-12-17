"use client";

import { useEffect, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { connectSocket } from "@/lib/socket";
import { supabase } from "@/lib/supabase";
import type { Socket } from "socket.io-client";
import CodeAssistantPanel from "@/components/CodeAssistantPanel";

interface SharedCodeEditorProps {
  sessionId: string;
}

interface CodeUpdate {
  sessionId: string;
  code: string;
  language: string;
  revision: number;
  userId: string;
  updatedAt: string;
}

interface JoinResponse {
  success: boolean;
  message: string;
  role?: string;
  status?: string;
  latestState?: CodeUpdate | null;
}

interface CodeChangeResponse {
  success: boolean;
  message: string;
  revision?: number;
}

interface PendingUpdate {
  code: string;
  language: string;
}

interface SavedFile {
  id: string;
  session_id: string;
  filename: string;
  language: string;
  content: string;
  updated_at: string;
}

interface FileResponse {
  success: boolean;
  message: string;
  file: SavedFile | null;
}

interface SessionEndedEvent {
  sessionId: string;
  reason?: string;
  message?: string;
  endedAt?: string;
}

const THROTTLE_INTERVAL = 300;
const AUTO_SAVE_DELAY = 800;

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

const languages = [
  { label: "JavaScript", value: "javascript" },
  { label: "TypeScript", value: "typescript" },
  { label: "Python", value: "python" },
  { label: "HTML", value: "html" },
  { label: "CSS", value: "css" },
  { label: "JSON", value: "json" },
  { label: "Java", value: "java" },
  { label: "C++", value: "cpp" },
];

const defaultCode = `// Welcome to CodeBridge!
// Connect. Learn. Build Together.

function greet(name) {
  return \`Hello, \${name}! Welcome to CodeBridge.\`;
}

console.log(greet("Developer"));
`;

export default function SharedCodeEditor({
  sessionId,
}: SharedCodeEditorProps) {
  const [language, setLanguage] = useState("javascript");
  const [code, setCode] = useState(defaultCode);
  const [connectionStatus, setConnectionStatus] =
    useState("Connecting...");
  const [role, setRole] = useState("");
  const [saveStatus, setSaveStatus] = useState("Loading file...");
  const [isEnded, setIsEnded] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);

  const isEndedRef = useRef(false);
  const socketRef = useRef<Socket | null>(null);
  const joinedRef = useRef(false);
  const mountedRef = useRef(false);

  // Revision tracking
  const revisionRef = useRef(0);

  // Prevent remote changes from being sent back.
  const lastRemoteCodeRef = useRef<string | null>(null);

  // Latest editor values
  const codeRef = useRef(defaultCode);
  const languageRef = useRef("javascript");

  // Socket throttling
  const lastEmitTimeRef = useRef(0);
  const throttleTimeoutRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingUpdateRef = useRef<PendingUpdate | null>(null);

  // Supabase auto-save
  const saveTimeoutRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<PendingUpdate | null>(null);
  const savingRef = useRef(false);

  const cleanupListener = useRef<
    ((data: CodeUpdate) => void) | null
  >(null);

  // ==========================================
  // SUPABASE SAVE QUEUE
  // ==========================================

  const processSaveQueue = async () => {
    if (isEndedRef.current || savingRef.current) return;

    savingRef.current = true;

    try {
      while (pendingSaveRef.current && !isEndedRef.current) {
        const snapshot = pendingSaveRef.current;
        pendingSaveRef.current = null;

        if (mountedRef.current) {
          setSaveStatus("Saving...");
        }

        try {
          const {
            data: { session },
            error: authError,
          } = await supabase.auth.getSession();

          if (isEndedRef.current) break;

          if (authError) {
            throw new Error(authError.message);
          }

          if (!session?.access_token) {
            throw new Error("Please log in to save your code.");
          }

          const response = await fetch(
            `${API_BASE_URL}/sessions/${sessionId}/file`,
            {
              method: "PUT",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${session.access_token}`,
              },
              body: JSON.stringify({
                code: snapshot.code,
                language: snapshot.language,
              }),
            }
          );

          const result = await response.json();

          if (!response.ok || !result.success) {
            throw new Error(
              result.message || "Unable to save code."
            );
          }

          if (!isEndedRef.current) {
            console.log("Code saved to Supabase successfully.");
          }
        } catch (error) {
          if (!isEndedRef.current) {
            console.error("Supabase save error:", error);

            if (mountedRef.current) {
              setSaveStatus("Save failed");
            }
          }
        }
      }

      if (mountedRef.current && !isEndedRef.current) {
        setSaveStatus("Saved");
      }
    } finally {
      savingRef.current = false;

      // Process any newer save only while the session is still active.
      if (pendingSaveRef.current && !isEndedRef.current) {
        void processSaveQueue();
      }
    }
  };

  // Schedule an automatic save.
  const scheduleAutoSave = (update: PendingUpdate) => {
    if (isEndedRef.current) return;

    pendingSaveRef.current = update;

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    if (mountedRef.current) {
      setSaveStatus("Unsaved changes");
    }

    saveTimeoutRef.current = setTimeout(() => {
      saveTimeoutRef.current = null;
      if (!isEndedRef.current) {
        void processSaveQueue();
      }
    }, AUTO_SAVE_DELAY);
  };

  // Save immediately, for language changes and normal cleanup.
  const saveImmediately = (update: PendingUpdate) => {
    if (isEndedRef.current) return;

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }

    pendingSaveRef.current = update;
    void processSaveQueue();
  };

  // ==========================================
  // SOCKET CODE UPDATE
  // ==========================================

  const sendCodeUpdate = (update: PendingUpdate) => {
    if (isEndedRef.current) return;

    const socket = socketRef.current;
    if (!socket?.connected || !joinedRef.current) return;

    socket.emit(
      "code:change",
      {
        sessionId,
        code: update.code,
        language: update.language,
      },
      (response: CodeChangeResponse) => {
        if (!response.success) {
          console.error("Code sync failed:", response.message);
          return;
        }

        if (typeof response.revision === "number") {
          revisionRef.current = Math.max(
            revisionRef.current,
            response.revision
          );
        }
      }
    );
  };

  // ==========================================
  // SOCKET THROTTLING
  // ==========================================

  const scheduleThrottledUpdate = (update: PendingUpdate) => {
    if (isEndedRef.current) return;

    pendingUpdateRef.current = update;

    const now = Date.now();
    const elapsed = now - lastEmitTimeRef.current;
    const remaining = THROTTLE_INTERVAL - elapsed;

    if (remaining <= 0) {
      if (throttleTimeoutRef.current) {
        clearTimeout(throttleTimeoutRef.current);
        throttleTimeoutRef.current = null;
      }

      const latestUpdate = pendingUpdateRef.current;
      pendingUpdateRef.current = null;

      if (latestUpdate && !isEndedRef.current) {
        lastEmitTimeRef.current = Date.now();
        sendCodeUpdate(latestUpdate);
      }

      return;
    }

    if (!throttleTimeoutRef.current) {
      throttleTimeoutRef.current = setTimeout(() => {
        throttleTimeoutRef.current = null;

        const latestUpdate = pendingUpdateRef.current;
        pendingUpdateRef.current = null;

        if (latestUpdate && !isEndedRef.current) {
          lastEmitTimeRef.current = Date.now();
          sendCodeUpdate(latestUpdate);
        }
      }, remaining);
    }
  };

  // ==========================================
  // LOAD SAVED CODE FROM SUPABASE
  // ==========================================

  const loadSavedCode = async () => {
    const {
      data: { session },
      error: authError,
    } = await supabase.auth.getSession();

    if (authError) {
      throw new Error(authError.message);
    }

    if (!session?.access_token) {
      throw new Error("Please log in to load your saved code.");
    }

    const response = await fetch(
      `${API_BASE_URL}/sessions/${sessionId}/file`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      }
    );

    const result: FileResponse = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(
        result.message || "Unable to load saved code."
      );
    }

    if (result.file) {
      codeRef.current = result.file.content;
      languageRef.current = result.file.language;

      setCode(result.file.content);
      setLanguage(result.file.language);
      setSaveStatus("Saved");

      console.log("Saved code loaded from Supabase.");
    } else {
      setSaveStatus("No saved file");
    }
  };

  // ==========================================
  // CONNECT AND JOIN SESSION
  // ==========================================

  useEffect(() => {
    mountedRef.current = true;
    isEndedRef.current = false;
    setIsEnded(false);

    let currentSocket: Socket | null = null;

    const handleSessionEnded = (data: SessionEndedEvent) => {
      if (data.sessionId !== sessionId) return;

      isEndedRef.current = true;
      setIsEnded(true);
      joinedRef.current = false;

      setConnectionStatus("Session ended");
      setSaveStatus("Session ended");

      if (throttleTimeoutRef.current) {
        clearTimeout(throttleTimeoutRef.current);
        throttleTimeoutRef.current = null;
      }

      pendingUpdateRef.current = null;

      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }

      // Discard unsaved pending work. Already saved Supabase content remains.
      pendingSaveRef.current = null;
    };

    const connectToSession = async () => {
      try {
        setConnectionStatus("Connecting...");
        setSaveStatus("Loading file...");

        // Load previously saved code before joining the live room.
        await loadSavedCode();

        if (!mountedRef.current || isEndedRef.current) return;

        const socket = await connectSocket();
        currentSocket = socket;
        socketRef.current = socket;

        // Listen for automatic or manual session termination.
        socket.on("session:ended", handleSessionEnded);

        if (!socket.connected) {
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => {
              socket.off("connect", handleConnect);
              socket.off("connect_error", handleError);
              reject(new Error("Connection timed out."));
            }, 10000);

            const handleConnect = () => {
              clearTimeout(timeout);
              socket.off("connect_error", handleError);
              resolve();
            };

            const handleError = (error: Error) => {
              clearTimeout(timeout);
              socket.off("connect", handleConnect);
              reject(error);
            };

            socket.once("connect", handleConnect);
            socket.once("connect_error", handleError);
          });
        }

        if (!mountedRef.current || isEndedRef.current) return;

        // Listen for remote code changes.
        const handleCodeUpdate = (data: CodeUpdate) => {
          if (isEndedRef.current || data.sessionId !== sessionId) return;
          if (data.revision <= revisionRef.current) return;

          revisionRef.current = data.revision;
          codeRef.current = data.code;
          languageRef.current = data.language;
          lastRemoteCodeRef.current = data.code;

          setCode(data.code);
          setLanguage(data.language);

          // Persist remote updates too, unless the session has ended.
          scheduleAutoSave({
            code: data.code,
            language: data.language,
          });

          console.log(
            "Remote code update applied. Revision:",
            data.revision
          );
        };

        socket.on("code:updated", handleCodeUpdate);
        cleanupListener.current = handleCodeUpdate;

        // Join the authorized session room.
        socket.emit(
          "session:join",
          sessionId,
          (response: JoinResponse) => {
            if (!mountedRef.current || isEndedRef.current) return;

            if (response.success) {
              joinedRef.current = true;
              setRole(response.role || "");
              setConnectionStatus("Connected · Live Sync");

              // Use a newer in-memory state if one exists.
              if (
                response.latestState &&
                response.latestState.revision > revisionRef.current
              ) {
                const latestState = response.latestState;

                revisionRef.current = latestState.revision;
                codeRef.current = latestState.code;
                languageRef.current = latestState.language;
                lastRemoteCodeRef.current = latestState.code;

                setCode(latestState.code);
                setLanguage(latestState.language);

                scheduleAutoSave({
                  code: latestState.code,
                  language: latestState.language,
                });
              }

              console.log("Joined CodeBridge session:", sessionId);
              console.log("Current revision:", revisionRef.current);
            } else {
              joinedRef.current = false;

              if (response.status === "ended") {
                handleSessionEnded({
                  sessionId,
                  reason: "ended",
                  message: response.message,
                });
              } else {
                setConnectionStatus("Access denied");
                console.error(
                  "Session join rejected:",
                  response.message
                );
              }
            }
          }
        );
      } catch (error) {
        if (!mountedRef.current || isEndedRef.current) return;

        const message =
          error instanceof Error ? error.message : "Connection failed";

        setConnectionStatus(message);
        setSaveStatus("Load failed");
        console.error("CodeBridge connection error:", error);
      }
    };

    void connectToSession();

    return () => {
      mountedRef.current = false;
      joinedRef.current = false;

      if (currentSocket) {
        currentSocket.off("session:ended", handleSessionEnded);
      }

      // Clear pending socket timer. Flush only if the session is still active.
      if (throttleTimeoutRef.current) {
        clearTimeout(throttleTimeoutRef.current);
        throttleTimeoutRef.current = null;
      }

      if (
        !isEndedRef.current &&
        pendingUpdateRef.current &&
        currentSocket?.connected
      ) {
        currentSocket.emit("code:change", {
          sessionId,
          ...pendingUpdateRef.current,
        });
      }

      pendingUpdateRef.current = null;

      // Clear the auto-save timer. Flush only if the session has not ended.
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }

      if (!isEndedRef.current && pendingSaveRef.current) {
        void processSaveQueue();
      } else if (isEndedRef.current) {
        pendingSaveRef.current = null;
      }

      if (currentSocket && cleanupListener.current) {
        currentSocket.off("code:updated", cleanupListener.current);
      }

      cleanupListener.current = null;

      if (socketRef.current === currentSocket) {
        socketRef.current = null;
      }
    };
  }, [sessionId]);

  // ==========================================
  // HANDLE LOCAL CODE CHANGES
  // ==========================================

  const handleCodeChange = (value: string | undefined) => {
    if (isEndedRef.current) return;

    const updatedCode = value ?? "";
    codeRef.current = updatedCode;
    setCode(updatedCode);

    // Ignore editor changes caused by remote updates.
    if (lastRemoteCodeRef.current === updatedCode) {
      lastRemoteCodeRef.current = null;
      return;
    }

    if (!joinedRef.current) return;

    const update: PendingUpdate = {
      code: updatedCode,
      language: languageRef.current,
    };

    scheduleThrottledUpdate(update);
    scheduleAutoSave(update);
  };

  // ==========================================
  // HANDLE LANGUAGE CHANGES
  // ==========================================

  const handleLanguageChange = (newLanguage: string) => {
    if (isEndedRef.current) return;

    languageRef.current = newLanguage;
    setLanguage(newLanguage);

    if (!joinedRef.current) return;

    // Send language changes immediately.
    if (throttleTimeoutRef.current) {
      clearTimeout(throttleTimeoutRef.current);
      throttleTimeoutRef.current = null;
    }

    pendingUpdateRef.current = null;

    const update: PendingUpdate = {
      code: codeRef.current,
      language: newLanguage,
    };

    lastEmitTimeRef.current = Date.now();
    sendCodeUpdate(update);
    saveImmediately(update);
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-xl border border-neutral-700 bg-[#171717]">
      {/* Editor Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-700 bg-[#262626] px-4 py-3">
        <div className="flex items-center gap-2">
          <div
            className={`h-2.5 w-2.5 rounded-full ${
              isEnded ? "bg-neutral-500" : "bg-orange-500"
            }`}
          />

          <div>
            <h2 className="text-sm font-semibold text-neutral-100">
              CodeBridge Editor
            </h2>

            <p className="text-xs text-neutral-400">
              {connectionStatus}
              {role && ` · ${role}`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setIsAssistantOpen((previous) => !previous)}
            disabled={isEnded}
            className="rounded-lg border border-orange-500/40 bg-orange-500/10 px-3 py-2 text-sm font-semibold text-orange-400 transition hover:bg-orange-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ✦ {isAssistantOpen ? "Close AI" : "AI Assistant"}
          </button>

          <span className="text-xs text-neutral-400">
            {saveStatus === "Saved" && "✓ "}
            {saveStatus}
          </span>

          <select
            value={language}
            disabled={isEnded}
            onChange={(event) =>
              handleLanguageChange(event.target.value)
            }
            className="rounded-lg border border-neutral-600 bg-neutral-800 px-3 py-2 text-sm text-white outline-none focus:border-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {languages.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isEnded && (
        <div
          className="border-b border-neutral-700 bg-neutral-800 px-4 py-2 text-sm text-neutral-300"
          role="status"
        >
          This session has ended. Your previously saved code is still available
          in read-only mode.
        </div>
      )}

      {/* Editor + AI Assistant */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Monaco Editor */}
        <div className="min-w-0 flex-1">
          <Editor
            height="100%"
            language={language}
            value={code}
            onChange={handleCodeChange}
            theme="vs-dark"
            options={{
              readOnly: isEnded,
              minimap: {
                enabled: true,
              },
              fontSize: 14,
              fontFamily: "JetBrains Mono, monospace",
              automaticLayout: true,
              wordWrap: "on",
              scrollBeyondLastLine: false,
              padding: {
                top: 16,
              },
              smoothScrolling: true,
              cursorBlinking: "smooth",
              formatOnPaste: true,
              tabSize: 2,
            }}
          />
        </div>

        {/* AI Assistant Panel */}
        {isAssistantOpen && (
          <aside className="w-full max-w-[380px] shrink-0 border-l border-neutral-700">
            <CodeAssistantPanel
              sessionId={sessionId}
              code={code}
              language={language}
              isEnded={isEnded}
              onApplyCode={(generatedCode) => {
                handleCodeChange(generatedCode);
              }}
            />
          </aside>
        )}
      </div>

      {/* Editor Footer */}
      <div className="flex items-center justify-between border-t border-neutral-700 bg-[#262626] px-4 py-2 text-xs text-neutral-400">
        <span>CodeBridge Workspace</span>

        <span className="text-orange-400">
          {languages.find((item) => item.value === language)?.label}
        </span>
      </div>
    </div>
  );
}
