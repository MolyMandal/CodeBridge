
"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";

interface CodeAssistantPanelProps {
  sessionId: string;
  code: string;
  language: string;
  isEnded: boolean;
  onApplyCode: (code: string) => void;
}

type AIAction = "explain" | "errors" | "improve" | "generate";

const actions: {
  id: AIAction;
  label: string;
  description: string;
  icon: string;
}[] = [
  {
    id: "explain",
    label: "Explain Code",
    description: "Understand your code step by step",
    icon: "✦",
  },
  {
    id: "errors",
    label: "Find Errors",
    description: "Identify bugs and possible fixes",
    icon: "⌕",
  },
  {
    id: "improve",
    label: "Improve Code",
    description: "Make your code cleaner and better",
    icon: "↗",
  },
  {
    id: "generate",
    label: "Generate Code",
    description: "Create code from your instructions",
    icon: "</>",
  },
];

export default function CodeAssistantPanel({
  sessionId,
  code,
  language,
  isEnded,
  onApplyCode,
}: CodeAssistantPanelProps) {
  const [activeAction, setActiveAction] = useState<AIAction>("explain");
  const [instruction, setInstruction] = useState("");
  const [answer, setAnswer] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const runAssistant = async (action: AIAction) => {
    if (isEnded || loading) return;

    if (!code.trim() && action !== "generate") {
      setError("Please add some code to the editor first.");
      return;
    }

    if (action === "generate" && !instruction.trim()) {
      setError("Please describe what code you want to generate.");
      return;
    }

    setActiveAction(action);
    setLoading(true);
    setError("");
    setAnswer("");

    try {
      const {
        data: { session },
        error: authError,
      } = await supabase.auth.getSession();

      if (authError) throw authError;

      if (!session?.access_token) {
        throw new Error("Please log in again.");
      }

      const API_URL =
        process.env.NEXT_PUBLIC_API_URL ||
        "http://localhost:5000/api";

      const response = await fetch(`${API_URL}/ai/assistant`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          sessionId,
          code,
          language,
          action,
          instruction: instruction.trim(),
        }),
      });

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.message || "Unable to get an AI response."
        );
      }

      setAnswer(result.answer);
    } catch (err) {
      console.error("CodeBridge AI error:", err);

      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const extractCode = (content: string) => {
    const match = content.match(/```(?:[\w+#.-]+)?\s*\n?([\s\S]*?)```/);
    return match?.[1]?.trim() || "";
  };

  const generatedCode = extractCode(answer);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-orange-500/20 bg-[#171717] text-white">

      {/* Header */}
      <div className="flex items-center justify-between border-b border-neutral-700 bg-[#222222] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-orange-500/15 text-orange-400">
              ✦
            </span>
            <div>
              <h2 className="text-sm font-bold">CodeBridge AI</h2>
              <p className="text-[11px] text-neutral-500">
                Powered by Gemini
              </p>
            </div>
          </div>
        </div>

        <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-1 text-[10px] text-emerald-400">
          AI Assistant
        </span>
      </div>

      {/* Actions */}
      <div className="grid grid-cols-2 gap-2 border-b border-neutral-700 p-3">
        {actions.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={isEnded || loading}
            onClick={() => runAssistant(item.id)}
            className={`rounded-lg border p-3 text-left transition ${
              activeAction === item.id
                ? "border-orange-500/50 bg-orange-500/10"
                : "border-neutral-700 bg-[#222222] hover:border-orange-500/30"
            } disabled:cursor-not-allowed disabled:opacity-50`}
          >
            <span className="text-lg text-orange-400">
              {item.icon}
            </span>

            <p className="mt-1 text-xs font-semibold">
              {item.label}
            </p>

            <p className="mt-1 text-[10px] leading-4 text-neutral-500">
              {item.description}
            </p>
          </button>
        ))}
      </div>

      {/* Response Area */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">

        {!answer && !loading && !error && (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-orange-500/20 bg-orange-500/10 text-3xl text-orange-400">
              ✦
            </div>

            <h3 className="mt-4 text-sm font-semibold">
              Your AI coding companion
            </h3>

            <p className="mt-2 max-w-[230px] text-xs leading-5 text-neutral-500">
              Choose an action above and let Gemini help you understand,
              debug and improve your code.
            </p>
          </div>
        )}

        {loading && (
          <div className="flex h-full min-h-[180px] flex-col items-center justify-center text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-neutral-700 border-t-orange-500" />

            <p className="mt-4 text-sm font-medium">
              Gemini is thinking...
            </p>

            <p className="mt-1 text-xs text-neutral-500">
              Analysing your code
            </p>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {answer && !loading && (
          <div>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-orange-400">
                AI Response
              </span>

              <button
                type="button"
                onClick={() => {
                  setAnswer("");
                  setError("");
                }}
                className="text-xs text-neutral-500 hover:text-white"
              >
                Clear
              </button>
            </div>

            <div className="whitespace-pre-wrap break-words text-sm leading-7 text-neutral-300">
              {answer}
            </div>

            {generatedCode && (
              <button
                type="button"
                disabled={isEnded}
                onClick={() => onApplyCode(generatedCode)}
                className="mt-4 w-full rounded-lg bg-orange-500 px-4 py-3 text-xs font-bold text-white transition hover:bg-orange-400 disabled:opacity-50"
              >
                Apply Code to Editor →
              </button>
            )}
          </div>
        )}
      </div>

      {/* Generate Instruction */}
      <div className="border-t border-neutral-700 bg-[#222222] p-3">
        <label className="mb-2 block text-xs font-semibold text-neutral-400">
          What would you like Gemini to generate?
        </label>

        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          disabled={isEnded || loading}
          placeholder="e.g. Create a responsive login form..."
          rows={2}
          className="w-full resize-none rounded-lg border border-neutral-700 bg-[#171717] p-3 text-xs text-white outline-none placeholder:text-neutral-600 focus:border-orange-500 disabled:opacity-50"
        />

        <button
          type="button"
          disabled={isEnded || loading || !instruction.trim()}
          onClick={() => runAssistant("generate")}
          className="mt-2 w-full rounded-lg bg-orange-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {loading && activeAction === "generate"
            ? "Generating..."
            : "Generate with Gemini →"}
        </button>

        {isEnded && (
          <p className="mt-2 text-center text-[10px] text-neutral-500">
            This session has ended. AI assistance is disabled.
          </p>
        )}
      </div>
    </div>
  );
}
