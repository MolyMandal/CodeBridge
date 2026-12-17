
"use client";

import { useState } from "react";
import {
  connectSocket,
  disconnectSocket,
  createUnauthenticatedTestSocket,
  createInvalidTokenTestSocket,
} from "@/lib/socket";

export default function SocketTestPage() {
  const [status, setStatus] = useState("Not connected");
  const [logs, setLogs] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const addLog = (message: string) => {
    setLogs((previous) => [
      ...previous,
      `${new Date().toLocaleTimeString()}: ${message}`,
    ]);
  };

  // Test authenticated connection
  const handleConnect = async () => {
    setLoading(true);
    setStatus("Connecting...");

    try {
      const socket = await connectSocket();

      socket.off("connect");
      socket.off("connect_error");
      socket.off("disconnect");

      socket.on("connect", () => {
        setStatus("Connected");
        addLog("PASS: Authenticated connection established");
        addLog(`Socket ID: ${socket.id}`);
      });

      socket.on("connect_error", (error) => {
        setStatus("Connection rejected");
        addLog(`Connection error: ${error.message}`);
      });

      socket.on("disconnect", (reason) => {
        setStatus("Disconnected");
        addLog(`Disconnected: ${reason}`);
      });

      if (socket.connected) {
        setStatus("Connected");
        addLog("PASS: Authenticated connection established");
        addLog(`Socket ID: ${socket.id}`);
      }
    } catch (error) {
      setStatus("Connection failed");

      addLog(
        error instanceof Error
          ? error.message
          : "Unknown connection error"
      );
    } finally {
      setLoading(false);
    }
  };

  // Test connection without authentication
  const handleUnauthenticatedTest = () => {
    setLoading(true);
    setStatus("Testing unauthenticated connection...");

    const testSocket = createUnauthenticatedTestSocket();

    let testFinished = false;

    const finishTest = (message: string, passed: boolean) => {
      if (testFinished) return;

      testFinished = true;
      setStatus(passed ? "Unauthenticated access blocked" : message);
      addLog(message);

      testSocket.disconnect();
      setLoading(false);
    };

    testSocket.once("connect", () => {
      finishTest(
        "FAIL: Server accepted a connection without authentication!",
        false
      );
    });

    testSocket.once("connect_error", (error) => {
      finishTest(
        `PASS: Server rejected unauthenticated connection. ${error.message}`,
        true
      );
    });

    testSocket.connect();

    setTimeout(() => {
      if (!testFinished) {
        finishTest(
          "INCONCLUSIVE: No authentication response received. Check server logs.",
          false
        );
      }
    }, 7000);
  };

  // Test connection using an invalid authentication token
  const handleInvalidTokenTest = () => {
    setLoading(true);
    setStatus("Testing invalid token...");

    const testSocket = createInvalidTokenTestSocket();

    let testFinished = false;

    const finishTest = (message: string, passed: boolean) => {
      if (testFinished) return;

      testFinished = true;
      setStatus(passed ? "Invalid token rejected" : message);
      addLog(message);

      testSocket.disconnect();
      setLoading(false);
    };

    testSocket.once("connect", () => {
      finishTest(
        "FAIL: Server accepted an invalid authentication token!",
        false
      );
    });

    testSocket.once("connect_error", (error) => {
      const rejected =
        error.message.toLowerCase().includes("invalid") ||
        error.message.toLowerCase().includes("expired");

      finishTest(
        rejected
          ? `PASS: Invalid token rejected. ${error.message}`
          : `INCONCLUSIVE: Connection error: ${error.message}`,
        rejected
      );
    });

    testSocket.connect();

    setTimeout(() => {
      if (!testFinished) {
        finishTest(
          "INCONCLUSIVE: No authentication response received.",
          false
        );
      }
    }, 7000);
  };

  // Disconnect authenticated socket
  const handleDisconnect = () => {
    disconnectSocket();
    setStatus("Disconnected");
    addLog("Socket disconnected manually");
  };

  return (
    <main className="min-h-screen bg-neutral-950 text-white flex items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-900 p-8">

        <h1 className="text-3xl font-bold text-orange-500">
          CodeBridge
        </h1>

        <h2 className="mt-3 text-xl font-semibold">
          Socket.IO Authentication Test
        </h2>

        <p className="mt-3 text-sm text-neutral-400">
          Test authenticated and unauthenticated real-time connections.
        </p>

        <div className="mt-6 rounded-lg bg-neutral-800 p-4">
          <p className="text-sm text-neutral-400">
            Connection Status
          </p>

          <p className="mt-2 font-semibold">
            {status}
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3">

          <button
            onClick={handleConnect}
            disabled={loading}
            className="w-full rounded-lg bg-orange-500 p-3 font-semibold hover:bg-orange-600 disabled:opacity-50"
          >
            Connect (Authenticated)
          </button>

          <button
            onClick={handleUnauthenticatedTest}
            disabled={loading}
            className="w-full rounded-lg border border-orange-500 p-3 font-semibold text-orange-400 hover:bg-neutral-800 disabled:opacity-50"
          >
            Test Without Authentication
          </button>

          <button
            onClick={handleInvalidTokenTest}
            disabled={loading}
            className="w-full rounded-lg border border-red-500 p-3 font-semibold text-red-400 hover:bg-neutral-800 disabled:opacity-50"
          >
            Test With Invalid Token
          </button>

          <button
            onClick={handleDisconnect}
            disabled={loading}
            className="w-full rounded-lg border border-neutral-700 p-3 font-semibold hover:bg-neutral-800 disabled:opacity-50"
          >
            Disconnect
          </button>

        </div>

        <div className="mt-6">
          <h3 className="mb-3 font-semibold">
            Connection Logs
          </h3>

          <div className="min-h-24 rounded-lg bg-neutral-950 p-4 text-sm text-green-400">
            {logs.length === 0 ? (
              <p className="text-neutral-500">
                No connection activity yet.
              </p>
            ) : (
              logs.map((log, index) => (
                <p key={index} className="mb-2 break-words">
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
