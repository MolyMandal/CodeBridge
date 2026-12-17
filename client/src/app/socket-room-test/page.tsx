
"use client";

import { useState } from "react";
import { connectSocket } from "@/lib/socket";
import type { Socket } from "socket.io-client";

export default function SocketRoomTestPage() {
  const [sessionId, setSessionId] = useState("");
  const [status, setStatus] = useState("Not connected");
  const [logs, setLogs] = useState<string[]>([]);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [loading, setLoading] = useState(false);

  const addLog = (message: string) => {
    setLogs((previous) => [
      `${new Date().toLocaleTimeString()} - ${message}`,
      ...previous,
    ]);
  };

  const handleConnectAndJoin = async () => {
    if (!sessionId.trim()) {
      addLog("Please enter a session ID.");
      return;
    }

    setLoading(true);

    try {
      const currentSocket = await connectSocket();

      setSocket(currentSocket);

      if (!currentSocket.connected) {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            currentSocket.off("connect", onConnect);
            currentSocket.off("connect_error", onError);
            reject(new Error("Connection timed out."));
          }, 10000);

          const onConnect = () => {
            clearTimeout(timeout);
            currentSocket.off("connect_error", onError);
            resolve();
          };

          const onError = (error: Error) => {
            clearTimeout(timeout);
            currentSocket.off("connect", onConnect);
            reject(error);
          };

          currentSocket.once("connect", onConnect);
          currentSocket.once("connect_error", onError);
        });
      }

      setStatus("Connected");
      addLog("Socket connected successfully.");

      currentSocket.emit(
        "session:join",
        sessionId.trim(),
        (response: {
          success: boolean;
          message: string;
          role?: string;
          status?: string;
        }) => {
          if (response.success) {
            setStatus("Joined session room");
            addLog(response.message);
            addLog(`Role: ${response.role}`);
            addLog(`Session status: ${response.status}`);
          } else {
            addLog(`Join rejected: ${response.message}`);
          }
        }
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";

      setStatus("Connection failed");
      addLog(message);
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = () => {
    if (socket) {
      socket.disconnect();
      setSocket(null);
      setStatus("Disconnected");
      addLog("Socket disconnected.");
    }
  };

  return (
    <main className="min-h-screen bg-[#171717] p-6 text-white md:p-10">
      <div className="mx-auto max-w-3xl space-y-6">

        <div>
          <p className="text-sm font-medium text-orange-400">
            CODEBRIDGE
          </p>

          <h1 className="mt-2 text-3xl font-bold">
            Socket.IO Room Test
          </h1>

          <p className="mt-2 text-neutral-400">
            Test authenticated access to a private session room.
          </p>
        </div>

        <div className="rounded-xl border border-neutral-700 bg-[#262626] p-5">
          <label className="mb-2 block text-sm text-neutral-300">
            Session ID
          </label>

          <input
            type="text"
            value={sessionId}
            onChange={(e) => setSessionId(e.target.value)}
            placeholder="Enter your session UUID"
            className="w-full rounded-lg border border-neutral-600 bg-neutral-900 px-4 py-3 text-sm text-white outline-none focus:border-orange-500"
          />

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              onClick={handleConnectAndJoin}
              disabled={loading}
              className="rounded-lg bg-orange-500 px-5 py-3 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {loading ? "Connecting..." : "Connect & Join"}
            </button>

            <button
              onClick={handleDisconnect}
              className="rounded-lg border border-neutral-600 px-5 py-3 text-sm font-semibold text-white hover:bg-neutral-700"
            >
              Disconnect
            </button>
          </div>

          <div className="mt-5 border-t border-neutral-700 pt-4">
            <p className="text-sm text-neutral-400">
              Connection status
            </p>

            <p className="mt-1 font-semibold text-orange-400">
              {status}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-neutral-700 bg-[#262626] p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold">Activity Logs</h2>

            <button
              onClick={() => setLogs([])}
              className="text-xs text-orange-400 hover:text-orange-300"
            >
              Clear logs
            </button>
          </div>

          <div className="min-h-40 space-y-2 rounded-lg bg-neutral-950 p-4">
            {logs.length === 0 ? (
              <p className="text-sm text-neutral-500">
                No activity yet.
              </p>
            ) : (
              logs.map((log, index) => (
                <p
                  key={index}
                  className="break-words text-sm text-neutral-300"
                >
                  {log}
                </p>
              ))
            )}
          </div>
        </div>

      </div>
    </main>
  );
}
