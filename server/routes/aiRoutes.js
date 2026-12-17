
const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const authenticateToken = require("../middleware/auth");

const router = express.Router();

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const allowedLanguages = [
  "javascript",
  "typescript",
  "python",
  "html",
  "css",
  "json",
  "java",
  "cpp",
];

const allowedActions = [
  "explain",
  "errors",
  "improve",
  "generate",
];

router.post("/assistant", authenticateToken, async (req, res) => {
  try {
    const { sessionId, code, language, action, instruction } =
      req.body || {};

    const userId = req.user.id;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(sessionId || "")) {
      return res.status(400).json({
        success: false,
        message: "A valid session ID is required.",
      });
    }

    if (
      typeof code !== "string" ||
      code.length > 200000
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid code or code is too large.",
      });
    }

    if (!allowedLanguages.includes(language)) {
      return res.status(400).json({
        success: false,
        message: "Unsupported programming language.",
      });
    }

    if (!allowedActions.includes(action)) {
      return res.status(400).json({
        success: false,
        message: "Unsupported AI action.",
      });
    }

    if (
      instruction !== undefined &&
      (typeof instruction !== "string" ||
        instruction.length > 2000)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid instruction.",
      });
    }

    // Verify session and its current status.
    const { data: session, error: sessionError } =
      await req.supabase
        .from("sessions")
        .select("id, mentor_id, status")
        .eq("id", sessionId)
        .maybeSingle();

    if (sessionError) throw sessionError;

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found.",
      });
    }

    // Verify mentor or active participant.
    const isMentor = session.mentor_id === userId;
    let isParticipant = false;

    if (!isMentor) {
      const { data: participant, error: participantError } =
        await req.supabase
          .from("session_participants")
          .select("id")
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .is("left_at", null)
          .maybeSingle();

      if (participantError) throw participantError;

      isParticipant = Boolean(participant);
    }

    if (!isMentor && !isParticipant) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to use this session assistant.",
      });
    }

    if (session.status !== "active") {
      return res.status(409).json({
        success: false,
        message: "AI Assistant is available only during active sessions.",
      });
    }

    const actionPrompts = {
      explain: "Explain the supplied code clearly, step by step.",
      errors: "Find bugs, errors, and potential issues. Explain how to fix them.",
      improve: "Suggest improvements for readability, performance, and best practices. Include an improved version of the code.",
      generate: "Help generate code based on the user's instruction.",
    };

    if (action === "generate" && !instruction?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Please provide an instruction for code generation.",
      });
    }

    const prompt = `
You are CodeBridge AI Assistant, a programming assistant
helping a mentor and student during a live coding session.

Programming language: ${language}

Task: ${actionPrompts[action]}

User instruction:
${instruction || "No additional instruction provided."}

Code:
\`\`\`${language}
${code}
\`\`\`

Give accurate, practical, beginner-friendly guidance.
When generating or improving code, provide the code in a code block.
Do not claim to have executed or tested code.
`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
    });

    const answer = response.text;

    if (!answer) {
      return res.status(502).json({
        success: false,
        message: "Gemini returned an empty response.",
      });
    }

    return res.status(200).json({
      success: true,
      answer,
    });
  } catch (error) {
    console.error("CodeBridge AI error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to generate an AI response. Please try again.",
    });
  }
});

module.exports = router;
