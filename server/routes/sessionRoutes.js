
const express = require("express");
const crypto = require("crypto");
const authenticateToken = require("../middleware/auth");

const router = express.Router();

// ==========================================
// HELPER: GENERATE SESSION CODE
// ==========================================

const generateSessionCode = () => {
  return `CB-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
};

// ==========================================
// CREATE SESSION (MENTOR ONLY)
// ==========================================

router.post("/create", authenticateToken, async (req, res) => {
  try {
    const { title } = req.body || {};
    const userId = req.user.id;

    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.trim().length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid session title is required (maximum 100 characters).",
      });
    }

    const cleanTitle = title.trim();

    const { data: profile, error: profileError } = await req.supabase
      .from("profiles")
      .select("id, role")
      .eq("id", userId)
      .maybeSingle();

    if (profileError) {
      console.error("Profile verification error:", profileError);

      return res.status(500).json({
        success: false,
        message: "Unable to verify user profile.",
      });
    }

    if (!profile || profile.role !== "mentor") {
      return res.status(403).json({
        success: false,
        message: "Only registered mentors can create sessions.",
      });
    }

    const { data: roleCheck, error: roleCheckError } =
      await req.supabase.rpc("has_profile_role", {
        required_role: "mentor",
      });

    if (roleCheckError) {
      console.error("Role verification error:", roleCheckError);

      return res.status(500).json({
        success: false,
        message: "Unable to verify user permissions.",
      });
    }

    if (roleCheck !== true) {
      return res.status(403).json({
        success: false,
        message: "Mentor permission denied.",
      });
    }

    let sessionCode = null;
    let sessionError = null;
    let created = false;

    for (let attempt = 1; attempt <= 3; attempt++) {
      sessionCode = generateSessionCode();

      const { error } = await req.supabase
        .from("sessions")
        .insert({
          mentor_id: userId,
          session_code: sessionCode,
          title: cleanTitle,
          status: "scheduled",
        });

      sessionError = error;

      if (!sessionError) {
        created = true;
        break;
      }

      if (sessionError.code !== "23505") {
        break;
      }
    }

    if (!created) {
      console.error("Session insertion error:", sessionError);

      if (sessionError?.code === "23505") {
        return res.status(409).json({
          success: false,
          message: "Unable to generate a unique session code. Please try again.",
        });
      }

      if (sessionError?.code === "42501") {
        return res.status(403).json({
          success: false,
          message: "Database permission denied.",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to create session.",
      });
    }

    const { data: session, error: selectError } = await req.supabase
      .from("sessions")
      .select("*")
      .eq("session_code", sessionCode)
      .eq("mentor_id", userId)
      .single();

    if (selectError || !session) {
      console.error("Session retrieval error:", selectError);

      return res.status(500).json({
        success: false,
        message: "Session created, but retrieving it failed.",
        sessionCreated: true,
        sessionCode,
      });
    }

    console.log("Session created successfully:", {
      sessionId: session.id,
      sessionCode: session.session_code,
      mentorId: userId,
    });

    return res.status(201).json({
      success: true,
      message: "Session created successfully!",
      insertVerified: true,
      selectVerified: true,
      session,
    });

  } catch (error) {
    console.error("Create session error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
});

// ==========================================
// JOIN SESSION (STUDENT ONLY)
// ==========================================

router.post("/join", authenticateToken, async (req, res) => {
  try {
    const { sessionCode } = req.body || {};
    const userId = req.user.id;

    if (
      typeof sessionCode !== "string" ||
      !sessionCode.trim() ||
      sessionCode.trim().length > 20
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid session code is required.",
      });
    }

    const cleanSessionCode = sessionCode.trim().toUpperCase();

    const { data: profile, error: profileError } = await req.supabase
      .from("profiles")
      .select("id, role")
      .eq("id", userId)
      .maybeSingle();

    if (profileError) {
      console.error("Student profile verification error:", profileError);

      return res.status(500).json({
        success: false,
        message: "Unable to verify student profile.",
      });
    }

    if (!profile || profile.role !== "student") {
      return res.status(403).json({
        success: false,
        message: "Only registered students can join sessions.",
      });
    }

    const { data, error } = await req.supabase.rpc(
      "join_session_by_code",
      {
        input_session_code: cleanSessionCode,
      }
    );

    if (error) {
      console.error("Join session error:", error);

      if (error.code === "P0002") {
        return res.status(404).json({
          success: false,
          message: "Session not found. Please check the session code.",
        });
      }

      if (error.code === "23505") {
        return res.status(409).json({
          success: false,
          message: "This session already has a student.",
        });
      }

      if (error.code === "42501") {
        return res.status(403).json({
          success: false,
          message: "You are not allowed to join this session.",
        });
      }

      if (error.code === "P0001") {
        return res.status(409).json({
          success: false,
          message: "This session cannot be joined.",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to join session.",
      });
    }

    if (!data || !data.session) {
      return res.status(500).json({
        success: false,
        message: "Unexpected response from session service.",
      });
    }

    return res.status(200).json({
      success: true,
      message: data.message || "Session joined successfully!",
      session: data.session,
    });

  } catch (error) {
    console.error("Join session error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
});

// ==========================================
// START SESSION (MENTOR ONLY)
// ==========================================

router.patch("/start/:sessionId", authenticateToken, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(sessionId)) {
      return res.status(400).json({
        success: false,
        message: "A valid session ID is required.",
      });
    }

    const { data: profile, error: profileError } = await req.supabase
      .from("profiles")
      .select("id, role")
      .eq("id", userId)
      .maybeSingle();

    if (profileError) {
      console.error("Mentor profile lookup error:", profileError);

      return res.status(500).json({
        success: false,
        message: "Unable to verify mentor profile.",
      });
    }

    if (!profile || profile.role !== "mentor") {
      return res.status(403).json({
        success: false,
        message: "Only registered mentors can start sessions.",
      });
    }

    const { data: session, error: sessionError } = await req.supabase
      .from("sessions")
      .select("id, mentor_id, status")
      .eq("id", sessionId)
      .eq("mentor_id", userId)
      .maybeSingle();

    if (sessionError) {
      console.error("Session lookup error:", sessionError);

      return res.status(500).json({
        success: false,
        message: "Unable to retrieve session.",
      });
    }

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found or you do not have permission to access it.",
      });
    }

    if (session.status !== "scheduled") {
      return res.status(409).json({
        success: false,
        message: `This session cannot be started because its status is ${session.status}.`,
      });
    }

    const { data: updatedSession, error: updateError } = await req.supabase
      .from("sessions")
      .update({
        status: "active",
        last_activity_at: new Date().toISOString(),
      })
      .eq("id", sessionId)
      .eq("mentor_id", userId)
      .eq("status", "scheduled")
      .select()
      .maybeSingle();

    if (updateError) {
      console.error("Start session update error:", updateError);

      if (updateError.code === "42501") {
        return res.status(403).json({
          success: false,
          message: "Database permission denied.",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to start session.",
      });
    }

    if (!updatedSession) {
      return res.status(409).json({
        success: false,
        message: "Session status changed. Please refresh and try again.",
      });
    }

    console.log("Session started successfully:", {
      sessionId: updatedSession.id,
      mentorId: updatedSession.mentor_id,
      status: updatedSession.status,
    });

    return res.status(200).json({
      success: true,
      message: "Session started successfully!",
      session: updatedSession,
    });

  } catch (error) {
    console.error("Start session unexpected error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
});

// ==========================================
// END SESSION (MENTOR ONLY)
// ==========================================

router.patch("/end/:sessionId", authenticateToken, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(sessionId)) {
      return res.status(400).json({
        success: false,
        message: "A valid session ID is required.",
      });
    }

    const { data: profile, error: profileError } = await req.supabase
      .from("profiles")
      .select("id, role")
      .eq("id", userId)
      .maybeSingle();

    if (profileError) {
      console.error("Mentor profile lookup error:", profileError);

      return res.status(500).json({
        success: false,
        message: "Unable to verify mentor profile.",
      });
    }

    if (!profile || profile.role !== "mentor") {
      return res.status(403).json({
        success: false,
        message: "Only registered mentors can end sessions.",
      });
    }

    const { data: session, error: sessionError } = await req.supabase
      .from("sessions")
      .select("id, mentor_id, status")
      .eq("id", sessionId)
      .eq("mentor_id", userId)
      .maybeSingle();

    if (sessionError) {
      console.error("Session lookup error:", sessionError);

      return res.status(500).json({
        success: false,
        message: "Unable to retrieve session.",
      });
    }

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found or you do not have permission to access it.",
      });
    }

    if (session.status === "ended") {
      return res.status(409).json({
        success: false,
        message: "This session has already ended.",
      });
    }

    const { data: updatedSession, error: updateError } = await req.supabase
      .from("sessions")
      .update({
        status: "ended",
        ended_at: new Date().toISOString(),
      })
      .eq("id", sessionId)
      .eq("mentor_id", userId)
      .in("status", ["scheduled", "active"])
      .select()
      .maybeSingle();

    if (updateError) {
      console.error("Session update error:", updateError);

      if (updateError.code === "42501") {
        return res.status(403).json({
          success: false,
          message: "Database permission denied.",
        });
      }

      return res.status(500).json({
        success: false,
        message: "Unable to end session.",
      });
    }

    if (!updatedSession) {
      return res.status(409).json({
        success: false,
        message: "Session status changed. Please refresh and try again.",
      });
    }

    console.log("Session ended successfully:", {
      sessionId: updatedSession.id,
      mentorId: updatedSession.mentor_id,
      endedAt: updatedSession.ended_at,
    });

    return res.status(200).json({
      success: true,
      message: "Session ended successfully!",
      session: updatedSession,
    });

  } catch (error) {
    console.error("End session unexpected error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
});

// ==========================================
// HELPER: VERIFY SESSION MEMBERSHIP
// ==========================================

const verifySessionAccess = async (supabase, sessionId, userId) => {
  const { data: session, error: sessionError } = await supabase
    .from("sessions")
    .select("id, mentor_id")
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionError) {
    throw sessionError;
  }

  if (!session) {
    return false;
  }

  if (session.mentor_id === userId) {
    return true;
  }

  const { data: participant, error: participantError } =
    await supabase
      .from("session_participants")
      .select("id")
      .eq("session_id", sessionId)
      .eq("user_id", userId)
      .is("left_at", null)
      .maybeSingle();

  if (participantError) {
    throw participantError;
  }

  return Boolean(participant);
};

// ==========================================
// LOAD SAVED SESSION CODE
// ==========================================

router.get("/:sessionId/file", authenticateToken, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(sessionId)) {
      return res.status(400).json({
        success: false,
        message: "A valid session ID is required.",
      });
    }

    const hasAccess = await verifySessionAccess(
      req.supabase,
      sessionId,
      userId
    );

    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to access this session file.",
      });
    }

    const { data: file, error } = await req.supabase
      .from("session_files")
      .select("id, session_id, filename, language, content, updated_at")
      .eq("session_id", sessionId)
      .eq("filename", "main")
      .maybeSingle();

    if (error) {
      console.error("Load session file error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to load saved code.",
      });
    }

    return res.status(200).json({
      success: true,
      message: file
        ? "Saved code loaded successfully."
        : "No saved code found for this session.",
      file: file || null,
    });

  } catch (error) {
    console.error("Load session file error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
});

// ==========================================
// SAVE SESSION CODE
// ==========================================

router.put("/:sessionId/file", authenticateToken, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;

    const { code, language } = req.body || {};

    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(sessionId)) {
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
        message: "Code must be valid text with a maximum of 200000 characters.",
      });
    }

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

    if (!allowedLanguages.includes(language)) {
      return res.status(400).json({
        success: false,
        message: "Unsupported programming language.",
      });
    }

    // Verify session existence and current status.
    const { data: session, error: sessionError } = await req.supabase
      .from("sessions")
      .select("id, mentor_id, status")
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionError) {
      console.error("Session verification error:", sessionError);

      return res.status(500).json({
        success: false,
        message: "Unable to verify session.",
      });
    }

    if (!session) {
      return res.status(404).json({
        success: false,
        message: "Session not found.",
      });
    }

    // Verify that the authenticated user is the mentor or assigned student.
    const isMentor = session.mentor_id === userId;
    let isParticipant = false;

    if (!isMentor) {
      const { data: participant, error: participantError } =
        await req.supabase
          .from("session_participants")
          .select("id")
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .maybeSingle();

      if (participantError) {
        throw participantError;
      }

      isParticipant = Boolean(participant);
    }

    if (!isMentor && !isParticipant) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to modify this session file.",
      });
    }

    // Only active sessions may save code. GET remains available for history.
    if (session.status !== "active") {
      return res.status(409).json({
        success: false,
        status: session.status,
        message:
          session.status === "ended"
            ? "This session has ended. Saving code is disabled."
            : "Code can only be saved during an active session.",
      });
    }

    // Insert or update the main file safely.
    const { data: savedFile, error: saveError } = await req.supabase
      .from("session_files")
      .upsert(
        {
          session_id: sessionId,
          filename: "main",
          content: code,
          language,
          updated_at: new Date().toISOString(),
        },
        {
          onConflict: "session_id,filename",
        }
      )
      .select()
      .single();

    if (saveError) {
      console.error("Save session file error:", saveError);

      return res.status(500).json({
        success: false,
        message: "Unable to save session code.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Code saved successfully!",
      file: savedFile,
    });

  } catch (error) {
    console.error("Save session file error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
    });
  }
});

module.exports = router;
