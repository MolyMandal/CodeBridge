
"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

interface Recording {
  id: string;
  file_name: string;
  file_size: number;
  duration_seconds: number;
  created_at: string;
}

interface SessionRecordingsProps {
  sessionId: string;
}

const API_URL = process.env.NEXT_PUBLIC_SOCKET_URL;

export default function SessionRecordings({
  sessionId,
}: SessionRecordingsProps) {
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const getToken = async () => {
    const {
      data: { session },
      error,
    } = await supabase.auth.getSession();

    if (error || !session?.access_token) {
      throw new Error("Please log in again to access recordings.");
    }

    return session.access_token;
  };

  const fetchRecordings = useCallback(async () => {
    try {
      setLoading(true);
      setError("");

      if (!API_URL) {
        throw new Error("API URL is not configured.");
      }

      const token = await getToken();

      const response = await fetch(
        `${API_URL}/api/recordings/${sessionId}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.message || "Failed to load recordings.");
      }

      setRecordings(result.recordings || []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while loading recordings."
      );
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    fetchRecordings();
  }, [fetchRecordings]);

  const handleDownload = async (recordingId: string) => {
    try {
      setDownloadingId(recordingId);
      setError("");

      const token = await getToken();

      const response = await fetch(
        `${API_URL}/api/recordings/${sessionId}/${recordingId}/download`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success || !result.downloadUrl) {
        throw new Error(result.message || "Unable to download recording.");
      }

      const link = document.createElement("a");
      link.href = result.downloadUrl;
      link.download = "";
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while downloading."
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const formatDuration = (seconds: number) => {
    const safeSeconds = Math.max(0, seconds || 0);
    const hours = Math.floor(safeSeconds / 3600);
    const minutes = Math.floor((safeSeconds % 3600) / 60);
    const remainingSeconds = safeSeconds % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, "0")}:${String(
        remainingSeconds
      ).padStart(2, "0")}`;
    }

    return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
  };

  const formatFileSize = (bytes: number) => {
    if (!bytes || bytes <= 0) return "0 MB";

    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const formatDate = (date: string) => {
    return new Date(date).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  return (
    <section className="mt-6 rounded-xl border border-neutral-700 bg-[#262626] p-5 text-white">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Session Recordings</h2>
          <p className="mt-1 text-sm text-neutral-400">
            View and download your saved session recordings.
          </p>
        </div>

        <button
          onClick={fetchRecordings}
          disabled={loading}
          className="rounded-lg border border-neutral-600 px-4 py-2 text-sm font-medium transition hover:border-orange-400 hover:text-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && (
        <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-10 text-center text-sm text-neutral-400">
          Loading recordings...
        </div>
      ) : recordings.length === 0 ? (
        <div className="py-10 text-center">
          <div className="mb-3 text-3xl">🎥</div>
          <p className="font-medium text-neutral-300">
            No recordings available yet.
          </p>
          <p className="mt-1 text-sm text-neutral-500">
            Your saved session recordings will appear here.
          </p>
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {recordings.map((recording) => (
            <div
              key={recording.id}
              className="flex flex-col gap-4 rounded-lg border border-neutral-700 bg-[#1f1f1f] p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="break-all font-medium text-neutral-100">
                  {recording.file_name}
                </p>

                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-400">
                  <span>
                    Duration: {formatDuration(recording.duration_seconds)}
                  </span>
                  <span>Size: {formatFileSize(recording.file_size)}</span>
                </div>

                <p className="mt-2 text-xs text-neutral-500">
                  {formatDate(recording.created_at)}
                </p>
              </div>

              <button
                onClick={() => handleDownload(recording.id)}
                disabled={downloadingId !== null}
                className="shrink-0 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {downloadingId === recording.id
                  ? "Preparing..."
                  : "Download"}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
