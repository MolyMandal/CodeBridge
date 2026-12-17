
import SharedCodeEditor from "@/components/SharedCodeEditor";

export default function EditorTestPage() {
  return (
    <main className="min-h-screen bg-[#171717] p-6 text-white md:p-10">
      <div className="mx-auto max-w-7xl space-y-6">
        <div>
          <p className="text-sm font-medium text-orange-400">
            CODEBRIDGE WORKSPACE
          </p>

          <h1 className="mt-2 text-3xl font-bold">
            Collaborative Code Editor
          </h1>

          <p className="mt-2 text-neutral-400">
            Connect. Learn. Build Together.
          </p>
        </div>

        <SharedCodeEditor
          sessionId="a86edca4-8a65-42ff-af7b-334ec3f2fa71"
        />
      </div>
    </main>
  );
}
