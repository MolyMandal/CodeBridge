"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

interface CreatedSession {
  id: string;
  title: string;
  session_code: string;
  status: string;
  created_at?: string;
}

export default function MentorDashboard() {
  const router = useRouter();

  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [startingSessionId, setStartingSessionId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [sessions, setSessions] = useState<CreatedSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const successTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const latestSession = sessions[0] ?? null;
  const activeCount = sessions.filter((item) => item.status === "active").length;
  const scheduledCount = sessions.filter((item) => item.status === "scheduled").length;
  const endedCount = sessions.filter((item) => item.status === "ended").length;

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    setError("");

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;

      if (!user) {
        setSessions([]);
        router.replace("/login");
        return;
      }

      const { data, error: sessionsError } = await supabase
        .from("sessions")
        .select("id, title, session_code, status, created_at")
        .eq("mentor_id", user.id)
        .order("created_at", { ascending: false });

      if (sessionsError) throw sessionsError;
      setSessions((data ?? []) as CreatedSession[]);
    } catch (err) {
      console.error("Load mentor sessions error:", err);
      setError(
        err instanceof Error ? err.message : "Unable to load your sessions."
      );
    } finally {
      setLoadingSessions(false);
    }
  }, [router]);

  useEffect(() => {
    void loadSessions();

    return () => {
      if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
    };
  }, [loadSessions]);

  const getAccessToken = async () => {
    const {
      data: { session: authSession },
      error: authError,
    } = await supabase.auth.getSession();

    if (authError) throw authError;
    if (!authSession?.access_token) throw new Error("Please log in again.");
    return authSession.access_token;
  };

  const showSuccess = (message: string) => {
    if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
    setSuccess(message);
    successTimeoutRef.current = setTimeout(() => {
      setSuccess("");
      successTimeoutRef.current = null;
    }, 5000);
  };

  const createSession = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSuccess("");

    try {
      const accessToken = await getAccessToken();
      const API_URL = process.env.NEXT_PUBLIC_SOCKET_URL;
      if (!API_URL) throw new Error("Backend URL is not configured.");

      const response = await fetch(`${API_URL}/api/sessions/create`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ title: title.trim() }),
      });

      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to create session.");
      }

      setTitle("");
      await loadSessions();
      showSuccess("Your coding session was created successfully!");
    } catch (err) {
      console.error("Create session error:", err);
      setError(
        err instanceof Error ? err.message : "Unable to create session. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const startSession = async (sessionId: string) => {
    setStartingSessionId(sessionId);
    setError("");
    setSuccess("");

    try {
      const accessToken = await getAccessToken();
      const API_URL = process.env.NEXT_PUBLIC_SOCKET_URL;
      if (!API_URL) throw new Error("Backend URL is not configured.");

      const response = await fetch(`${API_URL}/api/sessions/start/${sessionId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to start session.");
      }

      setSessions((current) =>
        current.map((item) =>
          item.id === sessionId ? { ...item, ...result.session } : item
        )
      );
      await loadSessions();
      showSuccess("Your session is now active!");
    } catch (err) {
      console.error("Start session error:", err);
      setError(
        err instanceof Error ? err.message : "Unable to start session. Please try again."
      );
    } finally {
      setStartingSessionId(null);
    }
  };

  const copyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setError("");
      showSuccess("Copied to clipboard!");
    } catch (err) {
      console.error("Copy failed:", err);
      setError("Unable to copy. Please try again.");
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setError("");

    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      setSessions([]);
      router.replace("/login");
      router.refresh();
    } catch (err) {
      console.error("Logout error:", err);
      setError(
        err instanceof Error ? err.message : "Unable to log out. Please try again."
      );
      setLoggingOut(false);
    }
  };

  const openWorkspace = (sessionId: string) => {
    router.push(`/session/${sessionId}`);
  };

  const statusStyles: Record<string, string> = {
    active: "border-emerald-500/25 bg-emerald-500/10 text-emerald-400",
    ended: "border-red-500/25 bg-red-500/10 text-red-400",
    scheduled: "border-amber-500/25 bg-amber-500/10 text-amber-300",
  };

  const formatDate = (value?: string) => {
    if (!value) return "Date unavailable";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Date unavailable";
    return date.toLocaleString([], {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <main className="min-h-screen bg-[#090909] px-4 py-6 text-white sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        {/* Header */}
        <header className="mb-8 flex flex-wrap items-center justify-between gap-5">
          <div>
            <div className="mb-3 flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-orange-500 shadow-[0_0_12px_rgba(249,115,22,0.8)]" />
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-orange-400">
                CodeBridge / Mentor
              </p>
            </div>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Mentor Dashboard
            </h1>
            <p className="mt-2 text-sm text-neutral-400 sm:text-base">
              Create sessions, guide learners and manage your coding history.
            </p>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="rounded-xl border border-red-500/30 bg-red-500/[0.06] px-4 py-2.5 text-sm font-semibold text-red-300 transition hover:border-red-400/50 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loggingOut ? "Logging out..." : "Logout"}
          </button>
        </header>

        {/* Overview */}
        <section className="mb-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/[0.08] bg-[#141414] p-5">
            <p className="text-sm text-neutral-400">Total sessions</p>
            <p className="mt-2 text-3xl font-bold">{sessions.length}</p>
            <p className="mt-1 text-xs text-neutral-500">Created by you</p>
          </div>
          <div className="rounded-2xl border border-emerald-500/15 bg-[#141414] p-5">
            <p className="text-sm text-neutral-400">Active sessions</p>
            <p className="mt-2 text-3xl font-bold text-emerald-400">{activeCount}</p>
            <p className="mt-1 text-xs text-neutral-500">Currently running</p>
          </div>
          <div className="rounded-2xl border border-red-500/15 bg-[#141414] p-5">
            <p className="text-sm text-neutral-400">Ended sessions</p>
            <p className="mt-2 text-3xl font-bold text-red-400">{endedCount}</p>
            <p className="mt-1 text-xs text-neutral-500">
              {scheduledCount} scheduled
            </p>
          </div>
        </section>

        {/* Notifications */}
        {error && (
          <div
            role="alert"
            className="mb-5 rounded-xl border border-red-500/25 bg-red-500/[0.08] p-4 text-sm text-red-300"
          >
            {error}
          </div>
        )}
        {success && (
          <div
            role="status"
            className="mb-5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] p-4 text-sm text-emerald-300"
          >
            {success}
          </div>
        )}

        {/* Create Session */}
        <section className="mb-8 overflow-hidden rounded-2xl border border-orange-500/20 bg-[#141414] shadow-[0_18px_60px_rgba(0,0,0,0.2)]">
          <div className="border-b border-white/[0.07] px-5 py-5 sm:px-7">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/10 text-xl text-orange-400">
                +
              </div>
              <div>
                <h2 className="text-lg font-semibold">Create a New Session</h2>
                <p className="mt-1 text-sm text-neutral-400">
                  Set up a coding workspace and invite your student.
                </p>
              </div>
            </div>
          </div>

          <form onSubmit={createSession} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-end sm:px-7 sm:py-6">
            <div className="flex-1">
              <label className="mb-2 block text-sm font-medium text-neutral-300">
                Session Title
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. HTML Fundamentals"
                className="w-full rounded-xl border border-white/10 bg-[#202020] px-4 py-3 text-white outline-none transition placeholder:text-neutral-500 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/10"
              />
              <p className="mt-2 text-xs text-neutral-500">
                Choose a clear topic your student will recognize.
              </p>
            </div>
            <button
              type="submit"
              disabled={loading || !title.trim()}
              className="rounded-xl bg-gradient-to-r from-orange-500 to-orange-600 px-7 py-3 font-semibold text-white shadow-lg shadow-orange-950/30 transition hover:from-orange-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-50 sm:min-w-48"
            >
              {loading ? "Creating..." : "Create Session"}
            </button>
          </form>
        </section>

        {/* Session History */}
        <section className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121212]">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] px-5 py-5 sm:px-7">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-orange-400">
                Workspace management
              </p>
              <h2 className="mt-1 text-xl font-semibold">My Sessions</h2>
              <p className="mt-1 text-sm text-neutral-400">
                View and manage all sessions you have created.
              </p>
            </div>
            <button
              type="button"
              onClick={loadSessions}
              disabled={loadingSessions}
              className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-neutral-200 transition hover:border-orange-500/40 hover:bg-white/[0.04] disabled:opacity-50"
            >
              {loadingSessions ? "Refreshing..." : "↻ Refresh"}
            </button>
          </div>

          {loadingSessions ? (
            <div className="p-10 text-center text-sm text-neutral-400">
              Loading your sessions...
            </div>
          ) : sessions.length === 0 ? (
            <div className="px-6 py-14 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-orange-500/20 bg-orange-500/[0.07] text-2xl text-orange-400">
                &lt;/&gt;
              </div>
              <h3 className="mt-4 text-lg font-semibold">No sessions yet</h3>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-neutral-400">
                Your coding sessions will appear here after you create your first one.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {sessions.map((item, index) => (
                <article
                  key={item.id}
                  className="px-5 py-5 transition hover:bg-white/[0.025] sm:px-7"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-500/10 text-xs font-bold text-orange-400">
                          {sessions.length - index}
                        </span>
                        <h3 className="truncate text-base font-semibold text-white">
                          {item.title}
                        </h3>
                        <span
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
                            statusStyles[item.status] ??
                            "border-neutral-600/30 bg-neutral-500/10 text-neutral-300"
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 pl-11 text-xs text-neutral-400">
                        <span>
                          Joining code:{" "}
                          <span className="font-semibold tracking-wide text-orange-300">
                            {item.session_code}
                          </span>
                        </span>
                        <span>{formatDate(item.created_at)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pl-11 lg:pl-0">
                      <button
                        type="button"
                        onClick={() => copyText(item.session_code)}
                        className="rounded-lg border border-white/10 px-3 py-2 text-xs font-semibold text-neutral-300 transition hover:border-orange-500/40 hover:text-white"
                      >
                        Copy Code
                      </button>

                      {item.status === "scheduled" && (
                        <button
                          type="button"
                          onClick={() => startSession(item.id)}
                          disabled={startingSessionId === item.id}
                          className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/15 disabled:opacity-50"
                        >
                          {startingSessionId === item.id ? "Starting..." : "Start"}
                        </button>
                      )}

                      {item.status !== "ended" && (
                        <button
                          type="button"
                          onClick={() => openWorkspace(item.id)}
                          className="rounded-lg bg-orange-500 px-3 py-2 text-xs font-semibold text-white transition hover:bg-orange-600"
                        >
                          Open Workspace →
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}

          <div className="border-t border-white/[0.07] px-5 py-3 sm:px-7">
            <p className="text-xs text-neutral-500">
              Sessions are sorted by newest first. Ended sessions remain in your history.
            </p>
          </div>
        </section>

        <footer className="py-7 text-center text-xs text-neutral-600">
          © 2026 CodeBridge. Learn together. Build better.
        </footer>
      </div>
    </main>
  );
}
