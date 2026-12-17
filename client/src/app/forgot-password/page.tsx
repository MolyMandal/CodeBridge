"use client";

import { useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const handleResetRequest = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setSuccess("");

    const normalizedEmail = email.trim().toLowerCase();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(normalizedEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    setLoading(true);

    try {
      const redirectTo = `${window.location.origin}/reset-password`;

      const { error: resetError } =
        await supabase.auth.resetPasswordForEmail(normalizedEmail, {
          redirectTo,
        });

      if (resetError) throw resetError;

      setSuccess(
        "If an account exists for this email, a password reset link will be sent. Please check your inbox and spam folder."
      );
    } catch (err) {
      console.error("Password reset request error:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to send the reset email. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#080605] p-5 text-white">
      <section className="w-full max-w-lg rounded-2xl border border-orange-500/20 bg-[#100906] p-7 shadow-2xl sm:p-10">
        <Link href="/login" className="text-3xl font-extrabold text-orange-500">
          CodeBridge<span className="text-white">.</span>
        </Link>

        <h1 className="mt-9 text-2xl font-bold">Forgot your password?</h1>
        <p className="mt-2 text-sm leading-6 text-neutral-400">
          Enter the email address associated with your account. We&apos;ll send
          you a link to reset your password.
        </p>

        <form onSubmit={handleResetRequest} className="mt-7 space-y-5">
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

          {error && (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">
              {error}
            </p>
          )}

          {success && (
            <p role="status" className="rounded-lg border border-green-500/30 bg-green-500/10 p-3 text-sm leading-6 text-green-400">
              {success}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-gradient-to-r from-orange-500 to-orange-600 p-3.5 font-bold text-white transition hover:from-orange-400 hover:to-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Sending..." : "Send Reset Link"}
          </button>
        </form>

        <p className="mt-7 text-center text-sm text-neutral-400">
          Remembered your password?{" "}
          <Link href="/login" className="font-semibold text-orange-400 hover:text-orange-300">
            Back to Sign In
          </Link>
        </p>
      </section>
    </main>
  );
}
