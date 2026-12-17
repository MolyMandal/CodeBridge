
import { Suspense } from "react";

import VideoCall from "@/components/VideoCall";
import SharedCodeEditor from "@/components/SharedCodeEditor";
import SessionChat from "@/components/SessionChat";
import SessionRecordings from "@/components/SessionRecordings";

interface SessionPageProps {
  params: Promise<{
    sessionId: string;
  }>;
}

async function SessionWorkspace({ params }: SessionPageProps) {
  const { sessionId } = await params;

  return (
    <main className="min-h-screen bg-[#171717] p-3 text-white md:p-6">
      <div className="mx-auto max-w-[1600px]">

        {/* Workspace Header */}
        <header className="mb-6">
          <p className="text-sm font-semibold tracking-widest text-orange-400">
            CODEBRIDGE
          </p>

          <h1 className="mt-2 text-2xl font-bold md:text-3xl">
            Coding Workspace
          </h1>

          <p className="mt-2 text-sm text-neutral-400">
            Collaborate, communicate, and code together.
          </p>

          <p className="mt-2 break-all text-xs text-neutral-500">
            Session ID: {sessionId}
          </p>
        </header>

        {/* Combined Workspace */}
        <div className="grid grid-cols-1 gap-4 lg:h-[calc(100vh-220px)] lg:min-h-[600px] lg:max-h-[800px] lg:grid-cols-2">

          {/* Left: Collaborative Code Editor */}
          <section className="h-[600px] min-h-0 overflow-hidden rounded-xl border border-orange-400/70 bg-[#262626] lg:h-full">
            <SharedCodeEditor sessionId={sessionId} />
          </section>

          {/* Right: Video Call + Chat */}
          <div className="grid min-h-0 grid-rows-2 gap-4 lg:h-full">

            {/* Video Call */}
            <section className="min-h-[320px] overflow-hidden rounded-xl border border-neutral-700 bg-[#262626]">
              <VideoCall sessionId={sessionId} />
            </section>

            {/* Session Chat */}
            <section className="min-h-[320px] overflow-hidden rounded-xl border border-neutral-700 bg-[#262626]">
              <SessionChat sessionId={sessionId} />
            </section>

          </div>
        </div>

        {/* Session Recording History */}
        <SessionRecordings sessionId={sessionId} />

      </div>
    </main>
  );
}

export default function SessionPage({ params }: SessionPageProps) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#171717] text-white">
          <p className="text-neutral-400">
            Loading CodeBridge workspace...
          </p>
        </main>
      }
    >
      <SessionWorkspace params={params} />
    </Suspense>
  );
}
