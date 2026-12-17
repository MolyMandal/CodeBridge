
"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";

export default function Home() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [result, setResult] = useState("");
  const [loading, setLoading] = useState(false);

  // Test account IDs
  const mentorId = "d2972268-d07b-4a0f-a8b0-fcd9df3272bf";
  const studentId = "8e091842-6806-40d6-8b2c-a74b17b0066f";

  const testProfileAccess = async () => {
    setLoading(true);
    setResult("");

    try {
      // Check the currently authenticated session
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError) throw sessionError;

      let user = session?.user;
      let usedExistingSession = false;

      // Reuse the session only if it belongs to the entered email
      if (
        user &&
        user.email?.toLowerCase() === email.trim().toLowerCase()
      ) {
        usedExistingSession = true;
      } else {
        // Sign out the previous account before switching users
        if (user) {
          const { error: signOutError } =
            await supabase.auth.signOut();

          if (signOutError) throw signOutError;
        }

        // Sign in with the newly entered credentials
        const { data: loginData, error: loginError } =
          await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          });

        if (loginError) throw loginError;

        user = loginData.user;
      }

      if (!user) {
        throw new Error("Unable to authenticate user.");
      }

      // Fetch the logged-in user's own profile
      const { data: ownProfile, error: ownError } =
        await supabase
          .from("profiles")
          .select("id, full_name, email, role")
          .eq("id", user.id)
          .maybeSingle();

      if (ownError) throw ownError;

      if (!ownProfile) {
        throw new Error("No profile found for this account.");
      }

      // Determine the other test account
      const otherUserId =
        user.id === mentorId ? studentId : mentorId;

      // Try to access the other user's profile
      const { data: otherProfile, error: otherError } =
        await supabase
          .from("profiles")
          .select("id, full_name, email, role")
          .eq("id", otherUserId)
          .maybeSingle();

      // Display security test results
      setResult(
        JSON.stringify(
          {
            loggedInUser: user.email,
            authenticatedRole: ownProfile.role,
            sessionStatus: usedExistingSession
              ? "PASS: Existing session restored"
              : "PASS: New account login successful",
            ownProfile,
            otherProfile,
            otherProfileAccess: otherError
              ? `Request error: ${otherError.message}`
              : otherProfile
                ? "WARNING: Other profile is accessible"
                : "PASS: Other profile is blocked",
          },
          null,
          2
        )
      );
    } catch (error) {
      console.error("Security test error:", error);

      setResult(
        error instanceof Error
          ? error.message
          : JSON.stringify(error)
      );
    } finally {
      setLoading(false);
    }
  };

  // Securely sign out from all sessions
  const secureSignOut = async () => {
    setLoading(true);

    try {
      const { error } = await supabase.auth.signOut({
        scope: "global",
      });

      if (error) throw error;

      setResult(
        "Global sign-out successful. Please sign in again."
      );

      setPassword("");
    } catch (error) {
      console.error("Secure sign-out error:", error);

      setResult(
        error instanceof Error
          ? error.message
          : "Unable to sign out."
      );
    } finally {
      setLoading(false);
    }
  };

  // Copy the current Supabase access token to clipboard
  const copyAccessToken = async () => {
    try {
      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();

      if (error) throw error;

      const token = session?.access_token;

      if (!token) {
        throw new Error("No active access token found. Please sign in again.");
      }

      await navigator.clipboard.writeText(token);

      setResult(
        "Access token copied successfully. Paste it directly into Thunder Client's Bearer Token field. Do not share it."
      );
    } catch (error) {
      console.error("Copy access token error:", error);

      setResult(
        error instanceof Error
          ? error.message
          : "Unable to copy access token."
      );
    }
  };

  return (
    <main className="min-h-screen bg-neutral-950 text-white flex items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-2xl border border-neutral-800 bg-neutral-900 p-8">
        <h1 className="text-3xl font-bold text-orange-500">
          CodeBridge
        </h1>

        <h2 className="mt-3 text-xl font-semibold">
          Security Testing
        </h2>

        <p className="mt-2 text-sm text-neutral-400">
          Sign in with a Mentor or Student test account
          to verify profile access permissions.
        </p>

        <div className="mt-6 space-y-4">
          <input
            type="email"
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-800 p-3 outline-none focus:border-orange-500"
          />

          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-800 p-3 outline-none focus:border-orange-500"
          />

          <button
            onClick={testProfileAccess}
            disabled={loading || !email || !password}
            className="w-full rounded-lg bg-orange-500 p-3 font-semibold text-white hover:bg-orange-600 disabled:opacity-50"
          >
            {loading ? "Testing..." : "Test Profile Access"}
          </button>

          <button
            onClick={secureSignOut}
            disabled={loading}
            className="w-full rounded-lg border border-red-500 p-3 font-semibold text-red-400 hover:bg-red-500/10 disabled:opacity-50"
          >
            {loading
              ? "Please wait..."
              : "Secure Sign Out (All Sessions)"}
          </button>

          <button
            onClick={copyAccessToken}
            disabled={loading}
            className="w-full rounded-lg border border-green-500 p-3 font-semibold text-green-400 hover:bg-green-500/10 disabled:opacity-50"
          >
            Copy Access Token
          </button>
        </div>

        {result && (
          <pre className="mt-6 overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-neutral-950 p-4 text-sm text-green-400">
            {result}
          </pre>
        )}
      </div>
    </main>
  );
}
