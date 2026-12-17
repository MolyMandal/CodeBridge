"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default function LoginPage() {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const { data, error: loginError } =
        await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });

      if (loginError) throw loginError;

      if (!data.user) {
        throw new Error("Unable to authenticate user.");
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", data.user.id)
        .maybeSingle();

      if (profileError) throw profileError;

      if (!profile) {
        await supabase.auth.signOut();
        throw new Error("Your profile was not found. Please contact support.");
      }

      if (profile.role === "mentor") {
        router.replace("/mentor/dashboard");
      } else if (profile.role === "student") {
        router.replace("/student/dashboard");
      } else {
        await supabase.auth.signOut();
        throw new Error("Your account has an invalid role.");
      }
    } catch (err) {
      console.error("Login error:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#080605] p-3 text-white sm:p-6 lg:p-8">
      <div className="mx-auto grid min-h-[calc(100vh-3rem)] max-w-[1450px] overflow-hidden rounded-3xl border border-orange-500/20 bg-gradient-to-br from-yellow-400 via-orange-500 to-red-800 p-2 sm:p-3 lg:grid-cols-[0.9fr_1.1fr]">

        {/* Login Form */}
        <section className="relative z-10 flex items-center justify-center rounded-2xl bg-[#100906] px-6 py-12 sm:px-10 lg:px-14">
          <div className="w-full max-w-md">
            <Link
              href="/login"
              className="text-3xl font-extrabold tracking-tight text-orange-500"
            >
              CodeBridge<span className="text-white">.</span>
            </Link>

            <h1 className="mt-9 text-3xl font-bold">Welcome Back</h1>
            <p className="mt-2 text-sm text-neutral-400">
              Sign in to continue to your workspace.
            </p>

            <form onSubmit={handleLogin} className="mt-8 space-y-5">
              <div>
                <label className="mb-2 block text-sm font-medium text-neutral-300">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-lg border border-neutral-800 bg-[#211713] p-3.5 text-white outline-none transition placeholder:text-neutral-500 focus:border-orange-500 focus:ring-1 focus:ring-orange-500"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <label className="block text-sm font-medium text-neutral-300">
                    Password
                  </label>
                  <Link
                    href="/forgot-password"
                    className="text-xs font-medium text-orange-400 transition hover:text-orange-300"
                  >
                    Forgot Password?
                  </Link>
                </div>

                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-neutral-800 bg-[#211713] p-3.5 pr-16 text-white outline-none transition placeholder:text-neutral-500 focus:border-orange-500 focus:ring-1 focus:ring-orange-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((current) => !current)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-orange-400 transition hover:text-orange-300"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-gradient-to-r from-orange-500 to-orange-600 p-3.5 font-bold text-white shadow-lg shadow-orange-900/20 transition hover:from-orange-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? "Signing In..." : "Sign In"}
              </button>
            </form>

            <p className="mt-7 text-center text-sm text-neutral-400">
              Don&apos;t have an account?{" "}
              <Link
                href="/register"
                className="font-semibold text-orange-400 transition hover:text-orange-300"
              >
                Create Account
              </Link>
            </p>

            <p className="mt-14 text-xs text-neutral-600">
              © 2026 CodeBridge. All rights reserved.
            </p>
          </div>
        </section>

        {/* Premium Abstract Artwork Panel - matches Registration */}
        <section className="relative hidden min-h-full overflow-hidden rounded-2xl bg-[#050608] lg:flex lg:items-center lg:justify-center">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_72%_52%,rgba(249,115,22,0.16),transparent_48%),radial-gradient(ellipse_at_18%_88%,rgba(194,65,12,0.10),transparent_38%)]" />

          <div
            className="pointer-events-none absolute inset-0 opacity-[0.10]"
            style={{
              backgroundImage:
                "linear-gradient(rgba(249,115,22,0.18) 1px, transparent 1px), linear-gradient(90deg, rgba(249,115,22,0.18) 1px, transparent 1px)",
              backgroundSize: "52px 52px",
              maskImage:
                "linear-gradient(to bottom, transparent, black 20%, black 80%, transparent)",
            }}
          />

          <div className="pointer-events-none absolute right-[8%] top-[9%] h-36 w-36 rotate-[18deg] rounded-2xl border border-orange-300/50 bg-gradient-to-br from-orange-400/15 via-orange-500/[0.03] to-transparent shadow-[0_0_55px_rgba(249,115,22,0.12)]" />

          <div className="pointer-events-none absolute right-[29%] top-[27%] h-44 w-44 rotate-[-12deg] rounded-2xl border border-orange-500/60 bg-gradient-to-br from-orange-500/20 via-[#111111]/20 to-transparent shadow-[0_0_75px_rgba(249,115,22,0.18)]" />

          <div className="pointer-events-none absolute bottom-[12%] right-[8%] h-52 w-52 rotate-[10deg] rounded-3xl border border-orange-500/50 bg-gradient-to-tr from-orange-600/20 via-transparent to-orange-300/10 shadow-[0_0_85px_rgba(249,115,22,0.18)]" />

          <div className="pointer-events-none absolute bottom-[18%] left-[8%] h-20 w-20 rotate-[-18deg] rounded-xl border border-orange-400/30 bg-orange-500/[0.04]" />

          <div className="pointer-events-none absolute right-[4%] top-[44%] h-px w-52 rotate-[-35deg] bg-gradient-to-r from-transparent via-orange-400/80 to-transparent shadow-[0_0_14px_rgba(249,115,22,0.8)]" />
          <div className="pointer-events-none absolute bottom-[24%] left-[16%] h-px w-48 rotate-[24deg] bg-gradient-to-r from-transparent via-orange-500/70 to-transparent shadow-[0_0_14px_rgba(249,115,22,0.7)]" />

          <div className="relative z-10 w-full max-w-xl px-10 py-16 xl:px-14">
            <div className="mb-8 inline-flex h-16 w-16 items-center justify-center rounded-2xl border border-orange-400/30 bg-orange-500/[0.08] shadow-[0_0_45px_rgba(249,115,22,0.14)]">
              <span className="text-3xl font-bold text-orange-400">{"</>"}</span>
            </div>

            <p className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-orange-400">
              CodeBridge Workspace
            </p>

            <h2 className="text-4xl font-extrabold leading-tight tracking-tight xl:text-5xl">
              Welcome Back.
              <br />
              <span className="text-orange-500">Let&apos;s Build Better.</span>
            </h2>

            <p className="mt-6 max-w-md text-sm leading-7 text-neutral-400 xl:text-base">
              Pick up where you left off. Connect with your mentor,
              collaborate in real time and keep building your skills.
            </p>

            <div className="mt-10 grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-md transition hover:border-orange-500/40">
                <div className="text-2xl font-semibold text-orange-400">{"</>"}</div>
                <p className="mt-3 text-xs font-medium text-neutral-300">
                  Real-time Coding
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-md transition hover:border-orange-500/40">
                <div className="text-2xl text-orange-400">♧</div>
                <p className="mt-3 text-xs font-medium text-neutral-300">
                  Live Mentoring
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-md transition hover:border-orange-500/40">
                <div className="text-2xl text-orange-400">◇</div>
                <p className="mt-3 text-xs font-medium text-neutral-300">
                  Collaboration
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
