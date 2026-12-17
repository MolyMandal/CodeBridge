
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

type UserRole = "mentor" | "student";

export default function RegisterPage() {
  const router = useRouter();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("student");

  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Validate full name.
  const validateName = (name: string) => {
    const trimmed = name.trim();
    const parts = trimmed.split(/\s+/);

    // Require at least first name and last name.
    if (parts.length < 2) {
      return "Please enter your full name (first and last name).";
    }

    // Allow letters, spaces, apostrophes and hyphens.
    const namePattern = /^[\p{L}]+(?:['’-][\p{L}]+)*$/u;

    for (const part of parts) {
      if (!namePattern.test(part)) {
        return "Name can contain only letters, spaces, hyphens and apostrophes.";
      }

      // Reject entries such as ABC or entirely uppercase words.
      if (!/\p{Ll}/u.test(part)) {
        return "Please enter your name using normal capitalization.";
      }
    }

    return "";
  };

  // Validate email.
  const validateEmail = (value: string) => {
    const emailPattern =
      /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)+$/;

    if (!emailPattern.test(value.trim())) {
      return "Please enter a valid email address.";
    }

    return "";
  };

  // Validate strong password.
  const validatePassword = (value: string) => {
    if (value.length < 8) {
      return "Password must contain at least 8 characters.";
    }

    if (!/[A-Z]/.test(value)) {
      return "Include at least one uppercase letter.";
    }

    if (!/[a-z]/.test(value)) {
      return "Include at least one lowercase letter.";
    }

    if (!/[0-9]/.test(value)) {
      return "Include at least one number.";
    }

    if (!/[^A-Za-z0-9]/.test(value)) {
      return "Include at least one special character.";
    }

    return "";
  };

  const handleRegister = async (
    e: React.FormEvent<HTMLFormElement>
  ) => {
    e.preventDefault();

    setError("");
    setSuccess("");

    const nameError = validateName(fullName);
    const emailError = validateEmail(email);
    const passwordError = validatePassword(password);

    if (nameError || emailError || passwordError) {
      setError(nameError || emailError || passwordError);
      return;
    }

    setLoading(true);

    try {
      const { data, error: signupError } =
        await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: {
            data: {
              full_name: fullName.trim().replace(/\s+/g, " "),
              role,
            },
          },
        });

      if (signupError) throw signupError;

      if (!data.user) {
        throw new Error("Unable to create your account.");
      }

      setPassword("");

      // Supabase may require email verification before login.
      if (!data.session) {
        setSuccess(
          "Account created! Please check your email to verify your account before signing in."
        );
        return;
      }

      // The database trigger creates the profile automatically.
      setSuccess("Account created successfully! Redirecting...");

      router.replace(
        role === "mentor"
          ? "/mentor/dashboard"
          : "/student/dashboard"
      );

    } catch (err) {
      console.error("Registration error:", err);

      setError(
        err instanceof Error
          ? err.message
          : "Unable to create your account. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#080605] p-3 text-white sm:p-6 lg:p-8">
      <div className="mx-auto grid min-h-[calc(100vh-3rem)] max-w-[1450px] overflow-hidden rounded-3xl border border-orange-500/20 bg-gradient-to-br from-yellow-400 via-orange-500 to-red-800 p-2 sm:p-3 lg:grid-cols-[0.9fr_1.1fr]">

        {/* Registration Form */}
        <section className="relative z-10 flex items-center justify-center rounded-2xl bg-[#100906] px-6 py-10 sm:px-10 lg:px-14">
          <div className="w-full max-w-md">

            <Link
              href="/login"
              className="text-3xl font-extrabold tracking-tight text-orange-500"
            >
              CodeBridge<span className="text-white">.</span>
            </Link>

            <h1 className="mt-8 text-3xl font-bold">
              Create Account
            </h1>

            <p className="mt-2 text-sm text-neutral-400">
              Join CodeBridge and start building together.
            </p>

            <form
              onSubmit={handleRegister}
              className="mt-8 space-y-5"
            >

              {/* Full Name */}
              <div>
                <label className="mb-2 block text-sm font-medium text-neutral-300">
                  Full Name
                </label>

                <input
                  type="text"
                  required
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Avish Sharma"
                  className="w-full rounded-lg border border-neutral-800 bg-[#211713] p-3.5 text-white outline-none transition placeholder:text-neutral-500 focus:border-orange-500 focus:ring-1 focus:ring-orange-500"
                />

                <p className="mt-1.5 text-xs text-neutral-500">
                  Enter your first name and last name.
                </p>
              </div>

              {/* Email */}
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

              {/* Password */}
              <div>
                <label className="mb-2 block text-sm font-medium text-neutral-300">
                  Password
                </label>

                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Create a strong password"
                    className="w-full rounded-lg border border-neutral-800 bg-[#211713] p-3.5 pr-16 text-white outline-none transition placeholder:text-neutral-500 focus:border-orange-500 focus:ring-1 focus:ring-orange-500"
                  />

                  <button
                    type="button"
                    onClick={() =>
                      setShowPassword(!showPassword)
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-orange-400 hover:text-orange-300"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>

                <div className="mt-2 space-y-1 text-xs text-neutral-500">
                  <p>Password requirements:</p>
                  <p>• At least 8 characters</p>
                  <p>• Uppercase and lowercase letters</p>
                  <p>• At least one number and special character</p>
                </div>
              </div>

              {/* Account Role */}
              <div>
                <label className="mb-3 block text-sm font-medium text-neutral-300">
                  Register As
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setRole("student")}
                    className={`rounded-lg border p-3 text-sm font-semibold transition ${
                      role === "student"
                        ? "border-orange-500 bg-orange-500/15 text-orange-400"
                        : "border-neutral-800 bg-[#211713] text-neutral-400 hover:border-neutral-600"
                    }`}
                  >
                    Student
                  </button>

                  <button
                    type="button"
                    onClick={() => setRole("mentor")}
                    className={`rounded-lg border p-3 text-sm font-semibold transition ${
                      role === "mentor"
                        ? "border-orange-500 bg-orange-500/15 text-orange-400"
                        : "border-neutral-800 bg-[#211713] text-neutral-400 hover:border-neutral-600"
                    }`}
                  >
                    Mentor
                  </button>
                </div>
              </div>

              {/* Error */}
              {error && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400"
                >
                  {error}
                </div>
              )}

              {/* Success */}
              {success && (
                <div
                  role="status"
                  className="rounded-lg border border-green-500/30 bg-green-500/10 p-3 text-sm text-green-400"
                >
                  {success}
                </div>
              )}

              {/* Submit */}
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-gradient-to-r from-orange-500 to-orange-600 p-3.5 font-bold text-white shadow-lg shadow-orange-900/20 transition hover:from-orange-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading
                  ? "Creating Account..."
                  : "Create Account"}
              </button>
            </form>

            {/* Login Link */}
            <p className="mt-7 text-center text-sm text-neutral-400">
              Already have an account?{" "}
              <Link
                href="/login"
                className="font-semibold text-orange-400 hover:text-orange-300"
              >
                Sign In
              </Link>
            </p>

            <p className="mt-12 text-xs text-neutral-600">
              © 2026 CodeBridge. All rights reserved.
            </p>
          </div>
        </section>

        {/* Right Artwork Panel - Premium Abstract Option 2 */}
        <section className="relative hidden min-h-full overflow-hidden rounded-2xl bg-[#050608] lg:flex lg:items-center lg:justify-center">

          {/* Soft ambient lighting */}
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_72%_52%,rgba(249,115,22,0.16),transparent_48%),radial-gradient(ellipse_at_18%_88%,rgba(194,65,12,0.10),transparent_38%)]" />

          {/* Subtle technical grid */}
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

          {/* Decorative geometric glass panels */}
          <div className="pointer-events-none absolute right-[8%] top-[9%] h-36 w-36 rotate-[18deg] rounded-2xl border border-orange-300/50 bg-gradient-to-br from-orange-400/15 via-orange-500/[0.03] to-transparent shadow-[0_0_55px_rgba(249,115,22,0.12)] backdrop-blur-[2px]" />

          <div className="pointer-events-none absolute right-[29%] top-[27%] h-44 w-44 rotate-[-12deg] rounded-2xl border border-orange-500/60 bg-gradient-to-br from-orange-500/20 via-[#111111]/20 to-transparent shadow-[0_0_75px_rgba(249,115,22,0.18)]" />

          <div className="pointer-events-none absolute bottom-[12%] right-[8%] h-52 w-52 rotate-[10deg] rounded-3xl border border-orange-500/50 bg-gradient-to-tr from-orange-600/20 via-transparent to-orange-300/10 shadow-[0_0_85px_rgba(249,115,22,0.18)]" />

          <div className="pointer-events-none absolute bottom-[18%] left-[8%] h-20 w-20 rotate-[-18deg] rounded-xl border border-orange-400/30 bg-orange-500/[0.04]" />

          {/* Fine orange light beams */}
          <div className="pointer-events-none absolute right-[4%] top-[44%] h-px w-52 rotate-[-35deg] bg-gradient-to-r from-transparent via-orange-400/80 to-transparent shadow-[0_0_14px_rgba(249,115,22,0.8)]" />
          <div className="pointer-events-none absolute bottom-[24%] left-[16%] h-px w-48 rotate-[24deg] bg-gradient-to-r from-transparent via-orange-500/70 to-transparent shadow-[0_0_14px_rgba(249,115,22,0.7)]" />

          {/* Main content */}
          <div className="relative z-10 w-full max-w-xl px-10 py-16 xl:px-14">

            <div className="mb-8 inline-flex h-16 w-16 items-center justify-center rounded-2xl border border-orange-400/30 bg-orange-500/[0.08] shadow-[0_0_45px_rgba(249,115,22,0.14)]">
              <span className="text-3xl font-bold text-orange-400">
                {"</>"}
              </span>
            </div>

            <p className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-orange-400">
              CodeBridge Workspace
            </p>

            <h2 className="text-4xl font-extrabold leading-tight tracking-tight xl:text-5xl">
              Learn Together.
              <br />
              <span className="text-orange-500">
                Build Better.
              </span>
            </h2>

            <p className="mt-6 max-w-md text-sm leading-7 text-neutral-400 xl:text-base">
              A collaborative coding platform for students and mentors
              to learn, build and innovate together.
            </p>

            {/* Feature cards */}
            <div className="mt-10 grid grid-cols-3 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/[0.035] p-4 backdrop-blur-md transition hover:border-orange-500/40">
                <div className="text-2xl font-semibold text-orange-400">
                  {"</>"}
                </div>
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
