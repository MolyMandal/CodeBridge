"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

interface JoinedSession {
  id: string;
  title: string;
  session_code: string;
  status: string;
  created_at?: string;
  joined_at?: string;
  mentor_id?: string;
}

type SessionFilter = "all" | "active" | "scheduled" | "ended";

export default function StudentDashboard() {
  const router = useRouter();

  const [sessionCode, setSessionCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [joinedSession, setJoinedSession] = useState<JoinedSession | null>(null);
  const [sessions, setSessions] = useState<JoinedSession[]>([]);
  const [filter, setFilter] = useState<SessionFilter>("all");
  const [studentName, setStudentName] = useState("Student");

  const loadSessionHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryError("");

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) {
        router.replace("/login");
        return;
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .maybeSingle();

      if (profileError) throw profileError;
      if (profile?.full_name) setStudentName(profile.full_name);

      // Load the student's participant records, then fetch the related sessions.
      const { data: participationRows, error: participationError } = await supabase
        .from("session_participants")
        .select("session_id, joined_at")
        .eq("user_id", user.id)
        .order("joined_at", { ascending: false });

      if (participationError) throw participationError;

      const participantRows = participationRows ?? [];
      const sessionIds = [...new Set(participantRows.map((row) => row.session_id).filter(Boolean))];

      if (sessionIds.length === 0) {
        setSessions([]);
        return;
      }

      const { data: sessionRows, error: sessionsError } = await supabase
        .from("sessions")
        .select("id, title, session_code, status, created_at, mentor_id")
        .in("id", sessionIds);

      if (sessionsError) throw sessionsError;

      const joinedAtBySession = new Map(
        participantRows.map((row) => [row.session_id, row.joined_at])
      );

      const orderedSessions = (sessionRows ?? [])
        .map((session) => ({
          ...session,
          joined_at: joinedAtBySession.get(session.id) ?? undefined,
        }))
        .sort((a, b) => {
          const aDate = new Date(a.joined_at ?? a.created_at ?? 0).getTime();
          const bDate = new Date(b.joined_at ?? b.created_at ?? 0).getTime();
          return bDate - aDate;
        });

      setSessions(orderedSessions);
    } catch (err) {
      console.error("Load student session history error:", err);
      setHistoryError(
        err instanceof Error
          ? err.message
          : "Unable to load your session history."
      );
    } finally {
      setLoadingHistory(false);
    }
  }, [router]);

  useEffect(() => {
    let mounted = true;

    const checkAuthentication = async () => {
      const {
        data: { session },
        error: authError,
      } = await supabase.auth.getSession();

      if (!mounted) return;

      if (authError || !session) {
        router.replace("/login");
        return;
      }

      void loadSessionHistory();
    };

    void checkAuthentication();

    return () => {
      mounted = false;
    };
  }, [router, loadSessionHistory]);

  const handleLogout = async () => {
    if (loggingOut) return;

    setLoggingOut(true);
    setError("");

    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;

      setJoinedSession(null);
      setSessions([]);
      router.replace("/login");
      router.refresh();
    } catch (err) {
      console.error("Logout error:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to log out. Please try again."
      );
      setLoggingOut(false);
    }
  };

  const handleJoinSession = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    setLoading(true);
    setError("");
    setSuccess("");
    setJoinedSession(null);

    try {
      const {
        data: { session },
        error: authError,
      } = await supabase.auth.getSession();

      console.log("Supabase session exists:", !!session);
      console.log("Supabase user exists:", !!session?.user);
      console.log("Authentication error:", authError?.message || "None");

      if (authError) throw authError;

      const accessToken = session?.access_token;
      if (!accessToken) throw new Error("Please log in again.");

      const API_URL = process.env.NEXT_PUBLIC_SOCKET_URL;
      if (!API_URL) throw new Error("Backend URL is not configured.");

      const response = await fetch(`${API_URL}/api/sessions/join`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          sessionCode: sessionCode.trim().toUpperCase(),
        }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to join the session.");
      }

      setJoinedSession(result.session);
      setSuccess("You joined the session successfully!");
      setSessionCode("");
      await loadSessionHistory();
    } catch (err) {
      console.error("Join session error:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const counts = useMemo(() => {
    const active = sessions.filter((s) => s.status?.toLowerCase() === "active").length;
    const scheduled = sessions.filter((s) => s.status?.toLowerCase() === "scheduled").length;
    const ended = sessions.filter((s) => s.status?.toLowerCase() === "ended").length;
    return { total: sessions.length, active, scheduled, ended };
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    if (filter === "all") return sessions;
    return sessions.filter((session) => session.status?.toLowerCase() === filter);
  }, [sessions, filter]);

  const statusStyle = (status: string) => {
    switch (status.toLowerCase()) {
      case "active":
        return "border-emerald-500/20 bg-emerald-500/10 text-emerald-400";
      case "scheduled":
        return "border-amber-500/20 bg-amber-500/10 text-amber-400";
      case "ended":
        return "border-red-500/20 bg-red-500/10 text-red-400";
      default:
        return "border-neutral-700 bg-neutral-800 text-neutral-300";
    }
  };

  const formatDate = (value?: string) => {
    if (!value) return "Date unavailable";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Date unavailable";
    return date.toLocaleString(undefined, {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <main className="min-h-screen bg-[#08090c] text-white">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -right-40 -top-48 h-[520px] w-[720px] rounded-full bg-orange-600/[0.08] blur-[120px]" />
        <div className="absolute -bottom-48 left-[20%] h-[420px] w-[600px] rounded-full bg-red-900/[0.07] blur-[120px]" />
      </div>

      <div className="relative mx-auto flex min-h-screen max-w-[1600px]">
        {/* Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-white/[0.07] bg-[#0b0c10]/90 px-5 py-7 lg:flex lg:flex-col">
          <div className="px-2">
            <p className="text-2xl font-extrabold tracking-tight text-orange-500">
              CodeBridge<span className="text-white">.</span>
            </p>
            <p className="mt-1 text-xs text-neutral-500">Student Workspace</p>
          </div>

          <nav className="mt-12 space-y-2">
            <a
              href="#dashboard"
              className="flex items-center gap-3 rounded-xl border border-orange-500/20 bg-gradient-to-r from-orange-500/20 to-orange-500/[0.04] px-4 py-3 text-sm font-semibold text-orange-300"
            >
              <span className="text-lg">▦</span> Dashboard
            </a>
            <a
              href="#my-sessions"
              className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm text-neutral-400 transition hover:bg-white/[0.04] hover:text-white"
            >
              <span className="text-lg">◷</span> My Sessions
            </a>
          </nav>

          <div className="mt-auto rounded-2xl border border-orange-500/15 bg-gradient-to-br from-orange-500/10 via-[#17110e] to-[#111216] p-4">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-500/15 text-xl text-orange-400">
              {"</>"}
            </div>
            <p className="mt-4 font-semibold">Learn · Code · Grow</p>
            <p className="mt-2 text-xs leading-5 text-neutral-400">
              Join sessions, learn from mentors and build your skills.
            </p>
            <div className="mt-4 h-1 w-16 rounded-full bg-gradient-to-r from-orange-500 to-transparent" />
          </div>
        </aside>

        {/* Main content */}
        <div className="min-w-0 flex-1 px-5 py-7 sm:px-8 lg:px-10 lg:py-9">
          <header id="dashboard" className="mb-8 flex flex-wrap items-start justify-between gap-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.25em] text-orange-500">
                ● CodeBridge / Student
              </p>
              <h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">
                Student Dashboard
              </h1>
              <p className="mt-2 text-sm text-neutral-400 sm:text-base">
                Welcome back, {studentName}. Keep learning and building your skills.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <div className="hidden rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-neutral-300 sm:block">
                {studentName}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                className="rounded-xl border border-red-500/30 px-4 py-2.5 text-sm font-semibold text-red-400 transition hover:bg-red-500/10 disabled:opacity-50"
              >
                {loggingOut ? "Logging out..." : "Logout"}
              </button>
            </div>
          </header>

          {/* Overview cards */}
          <section className="mb-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-orange-500/15 bg-gradient-to-br from-orange-500/[0.10] to-[#151416] p-5">
              <p className="text-sm text-neutral-400">Total Sessions</p>
              <p className="mt-3 text-3xl font-bold">{counts.total}</p>
              <p className="mt-1 text-xs text-neutral-500">Sessions you've joined</p>
            </div>
            <div className="rounded-2xl border border-emerald-500/15 bg-gradient-to-br from-emerald-500/[0.08] to-[#121515] p-5">
              <p className="text-sm text-neutral-400">Active Sessions</p>
              <p className="mt-3 text-3xl font-bold text-emerald-400">{counts.active}</p>
              <p className="mt-1 text-xs text-neutral-500">Currently available</p>
            </div>
            <div className="rounded-2xl border border-violet-500/15 bg-gradient-to-br from-violet-500/[0.08] to-[#141219] p-5">
              <p className="text-sm text-neutral-400">Scheduled</p>
              <p className="mt-3 text-3xl font-bold text-violet-300">{counts.scheduled}</p>
              <p className="mt-1 text-xs text-neutral-500">Coming up</p>
            </div>
            <div className="rounded-2xl border border-red-500/15 bg-gradient-to-br from-red-500/[0.08] to-[#171214] p-5">
              <p className="text-sm text-neutral-400">Completed Sessions</p>
              <p className="mt-3 text-3xl font-bold text-red-300">{counts.ended}</p>
              <p className="mt-1 text-xs text-neutral-500">Kept in your history</p>
            </div>
          </section>

          {/* Join session + learning banner */}
          <section className="mb-7 grid gap-5 xl:grid-cols-[1.25fr_0.85fr]">
            <div className="overflow-hidden rounded-2xl border border-orange-500/30 bg-gradient-to-br from-[#1c1512] via-[#151315] to-[#111216]">
              <div className="border-b border-white/[0.07] px-6 py-5">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-orange-500/15 text-xl text-orange-400">
                    ♧
                  </div>
                  <div>
                    <h2 className="text-lg font-bold">Join a Coding Session</h2>
                    <p className="mt-1 text-sm text-neutral-400">
                      Enter the session code provided by your mentor.
                    </p>
                  </div>
                </div>
              </div>

              <form onSubmit={handleJoinSession} className="p-6">
                <label className="mb-2 block text-sm font-semibold text-neutral-200">
                  Session Code
                </label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={sessionCode}
                    onChange={(e) => setSessionCode(e.target.value.toUpperCase())}
                    placeholder="e.g. CB-BD3C8B1E"
                    className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-4 py-3.5 text-white uppercase outline-none transition placeholder:normal-case placeholder:text-neutral-600 focus:border-orange-500/70 focus:ring-2 focus:ring-orange-500/10"
                  />
                  <button
                    type="submit"
                    disabled={loading || !sessionCode.trim()}
                    className="rounded-xl bg-gradient-to-r from-orange-500 to-orange-600 px-7 py-3.5 text-sm font-bold text-white shadow-lg shadow-orange-950/30 transition hover:from-orange-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {loading ? "Joining..." : "Join Session →"}
                  </button>
                </div>

                {error && (
                  <p role="alert" className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
                    {error}
                  </p>
                )}
                {success && (
                  <p role="status" className="mt-4 rounded-xl border border-emerald-500/20 bg-emerald-500/10 p-3 text-sm text-emerald-300">
                    {success}
                  </p>
                )}
              </form>
            </div>

            <div className="relative flex min-h-[220px] flex-col justify-center overflow-hidden rounded-2xl border border-orange-500/15 bg-[#141114] p-7">
              <div className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 rounded-full bg-orange-500/15 blur-[70px]" />
              <div className="pointer-events-none absolute -bottom-20 right-10 h-48 w-48 rounded-full bg-red-600/10 blur-[65px]" />
              <div className="relative">
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-orange-400">
                  Your learning journey
                </p>
                <h2 className="mt-4 text-3xl font-extrabold leading-tight">
                  Keep Learning.
                  <br />
                  <span className="text-orange-500">Keep Building.</span>
                </h2>
                <p className="mt-4 max-w-xs text-sm leading-6 text-neutral-400">
                  Collaborate with mentors, solve problems and turn every session into progress.
                </p>
                <div className="mt-5 inline-flex items-center rounded-full border border-orange-500/20 bg-orange-500/[0.08] px-3 py-1.5 text-xs font-medium text-orange-300">
                  {"</>"} &nbsp; Learn by building
                </div>
              </div>
              <div className="pointer-events-none absolute bottom-5 right-6 hidden text-7xl font-black text-orange-500/[0.08] sm:block">
                {"</>"}
              </div>
            </div>
          </section>

          {/* Joined session success card */}
          {joinedSession && (
            <section className="mb-7 rounded-2xl border border-orange-500/30 bg-orange-500/[0.06] p-5">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-orange-400">
                    Session joined successfully
                  </p>
                  <h3 className="mt-2 text-lg font-bold">{joinedSession.title}</h3>
                  <p className="mt-1 text-sm text-neutral-400">
                    Code: <span className="font-semibold text-orange-300">{joinedSession.session_code}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => router.push(`/session/${joinedSession.id}`)}
                  disabled={joinedSession.status?.toLowerCase() === "ended"}
                  className="rounded-xl bg-orange-500 px-5 py-3 text-sm font-bold text-white transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {joinedSession.status?.toLowerCase() === "ended" ? "Session Ended" : "Open Workspace →"}
                </button>
              </div>
            </section>
          )}

          {/* Session history */}
          <section id="my-sessions" className="overflow-hidden rounded-2xl border border-white/[0.09] bg-[#111216]/95">
            <div className="flex flex-col gap-4 border-b border-white/[0.07] px-6 py-5 md:flex-row md:items-center md:justify-between">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-orange-500">
                  Workspace Management
                </p>
                <h2 className="mt-1 text-xl font-bold">My Learning Sessions</h2>
                <p className="mt-1 text-sm text-neutral-400">
                  All the coding sessions you have joined.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as SessionFilter)}
                  className="rounded-xl border border-white/10 bg-[#1b1c21] px-3 py-2.5 text-sm text-neutral-200 outline-none focus:border-orange-500"
                  aria-label="Filter sessions"
                >
                  <option value="all">All Sessions</option>
                  <option value="active">Active</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="ended">Ended</option>
                </select>
                <button
                  type="button"
                  onClick={() => void loadSessionHistory()}
                  disabled={loadingHistory}
                  className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-neutral-200 transition hover:border-orange-500/40 hover:bg-white/[0.04] disabled:opacity-50"
                >
                  {loadingHistory ? "Refreshing..." : "↻ Refresh"}
                </button>
              </div>
            </div>

            {historyError && (
              <div role="alert" className="m-5 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300">
                {historyError}
                <p className="mt-2 text-xs text-red-200/70">
                  Open the browser console for the exact Supabase error. If it reports permission denied, check the SELECT policies on session_participants and sessions.
                </p>
              </div>
            )}

            {loadingHistory ? (
              <div className="px-6 py-14 text-center text-sm text-neutral-400">
                Loading your learning sessions...
              </div>
            ) : filteredSessions.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-orange-500/20 bg-orange-500/[0.08] text-2xl text-orange-400">
                  {"</>"}
                </div>
                <h3 className="mt-4 font-semibold">
                  {sessions.length === 0 ? "No sessions yet" : "No sessions in this filter"}
                </h3>
                <p className="mt-2 text-sm text-neutral-500">
                  {sessions.length === 0
                    ? "Enter a joining code above to start learning with your mentor."
                    : "Try selecting another session status."}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {filteredSessions.map((session, index) => {
                  const ended = session.status?.toLowerCase() === "ended";
                  const canOpen = session.status?.toLowerCase() === "active";

                  return (
                    <div
                      key={session.id}
                      className="flex flex-col gap-4 px-5 py-5 transition hover:bg-white/[0.025] sm:flex-row sm:items-center sm:px-6"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-4">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-orange-500/15 bg-orange-500/[0.08] text-lg font-bold text-orange-400">
                          {"</>"}
                        </div>
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-white">
                            {session.title || "Untitled Session"}
                          </h3>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
                            <span>{formatDate(session.joined_at ?? session.created_at)}</span>
                            <span className="hidden text-neutral-700 sm:inline">•</span>
                            <span>Mentor-led session</span>
                            <span className="hidden text-neutral-700 sm:inline">•</span>
                            <span>
                              Code: <span className="font-semibold text-orange-300">{session.session_code}</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                        <span className={`rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide ${statusStyle(session.status || "")}`}>
                          {session.status || "Unknown"}
                        </span>
                        {canOpen ? (
                          <button
                            type="button"
                            onClick={() => router.push(`/session/${session.id}`)}
                            className="rounded-xl bg-orange-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-orange-400"
                          >
                            Open Workspace →
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled
                            className="cursor-not-allowed rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-neutral-500"
                            title={ended ? "This session has ended" : "This session is not active yet"}
                          >
                            {ended ? "Session Ended" : "Not Available"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="border-t border-white/[0.06] px-6 py-4 text-xs text-neutral-500">
              Showing {filteredSessions.length} of {sessions.length} joined sessions.
            </div>
          </section>

          <footer className="mt-7 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-600">
            <span>© 2026 CodeBridge. All rights reserved.</span>
            <span>Learn · Collaborate · Grow</span>
          </footer>
        </div>
      </div>
    </main>
  );
}
