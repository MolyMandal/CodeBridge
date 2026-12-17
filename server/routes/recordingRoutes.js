
const express = require("express");
const multer = require("multer");
const crypto = require("crypto");
const authenticateToken = require("../middleware/auth");

const router = express.Router();

const BUCKET_NAME = "session-recordings";
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB

// ==========================================
// MULTER CONFIGURATION
// ==========================================

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
  },
  fileFilter: (req, file, callback) => {
    // Accept WebM MIME types, including codec information.
    if (!file.mimetype.startsWith("video/webm")) {
      return callback(new Error("Only WebM recordings are allowed."));
    }

    callback(null, true);
  },
});

const uuidRegex =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ==========================================
// VERIFY SESSION ACCESS
// ==========================================

// Verify mentor or active student membership.
const verifySessionAccess = async (supabase, sessionId, userId) => {
  const { data: session, error } = await supabase
    .from("sessions")
    .select("id, mentor_id, status")
    .eq("id", sessionId)
    .maybeSingle();

  if (error) throw error;
  if (!session) return null;

  if (session.mentor_id === userId) {
    return session;
  }

  const { data: participant, error: participantError } =
    await supabase
      .from("session_participants")
      .select("id")
      .eq("session_id", sessionId)
      .eq("user_id", userId)
      .is("left_at", null)
      .maybeSingle();

  if (participantError) throw participantError;

  return participant ? session : null;
};

// ==========================================
// UPLOAD SESSION RECORDING
// ==========================================

router.post(
  "/:sessionId/upload",
  authenticateToken,
  (req, res, next) => {
    upload.single("recording")(req, res, (error) => {
      if (error) {
        return res.status(400).json({
          success: false,
          message:
            error.code === "LIMIT_FILE_SIZE"
              ? "Recording exceeds the 50 MB upload limit."
              : error.message,
        });
      }

      next();
    });
  },
  async (req, res) => {
    let uploadedPath = null;

    try {
      const { sessionId } = req.params;
      const userId = req.user.id;
      const durationSeconds = Number(req.body.durationSeconds);

      if (!uuidRegex.test(sessionId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid session ID.",
        });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "Recording file is required.",
        });
      }

      if (
        !Number.isFinite(durationSeconds) ||
        durationSeconds <= 0 ||
        durationSeconds > 86400
      ) {
        return res.status(400).json({
          success: false,
          message: "A valid recording duration is required.",
        });
      }

      const session = await verifySessionAccess(
        req.supabase,
        sessionId,
        userId
      );

      if (!session) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to upload this recording.",
        });
      }

      if (session.status !== "active") {
        return res.status(409).json({
          success: false,
          message: "Only active sessions can upload recordings.",
        });
      }

      const fileName = `recording-${Date.now()}.webm`;

      uploadedPath = `${sessionId}/${userId}/${crypto.randomUUID()}.webm`;

      // Upload file to private Supabase Storage.
      const { error: storageError } = await req.supabase.storage
        .from(BUCKET_NAME)
        .upload(uploadedPath, req.file.buffer, {
          contentType: "video/webm",
          upsert: false,
        });

      if (storageError) throw storageError;

      // Save recording metadata in the database.
      const { data: recording, error: databaseError } =
        await req.supabase
          .from("session_recordings")
          .insert({
            session_id: sessionId,
            uploaded_by: userId,
            file_path: uploadedPath,
            file_name: fileName,
            file_size: req.file.size,
            duration_seconds: Math.round(durationSeconds),
          })
          .select()
          .single();

      if (databaseError) {
        await req.supabase.storage
          .from(BUCKET_NAME)
          .remove([uploadedPath]);

        uploadedPath = null;
        throw databaseError;
      }

      return res.status(201).json({
        success: true,
        message: "Session recording uploaded successfully.",
        recording,
      });
    } catch (error) {
      console.error("Recording upload error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to upload session recording.",
      });
    }
  }
);

// ==========================================
// GET SESSION RECORDINGS
// ==========================================

router.get("/:sessionId", authenticateToken, async (req, res) => {
  try {
    const { sessionId } = req.params;

    if (!uuidRegex.test(sessionId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid session ID.",
      });
    }

    const hasAccess = await verifySessionAccess(
      req.supabase,
      sessionId,
      req.user.id
    );

    if (!hasAccess) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to view these recordings.",
      });
    }

    const { data, error } = await req.supabase
      .from("session_recordings")
      .select(
        "id, session_id, uploaded_by, file_path, file_name, file_size, duration_seconds, created_at"
      )
      .eq("session_id", sessionId)
      .order("created_at", { ascending: false });

    if (error) throw error;

    return res.status(200).json({
      success: true,
      recordings: data,
    });
  } catch (error) {
    console.error("Fetch recordings error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to retrieve session recordings.",
    });
  }
});

// ==========================================
// GET SECURE RECORDING DOWNLOAD URL
// ==========================================

router.get(
  "/:sessionId/:recordingId/download",
  authenticateToken,
  async (req, res) => {
    try {
      const { sessionId, recordingId } = req.params;

      if (!uuidRegex.test(sessionId) || !uuidRegex.test(recordingId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid session or recording ID.",
        });
      }

      const hasAccess = await verifySessionAccess(
        req.supabase,
        sessionId,
        req.user.id
      );

      if (!hasAccess) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to download this recording.",
        });
      }

      const { data: recording, error } = await req.supabase
        .from("session_recordings")
        .select("file_path, file_name")
        .eq("id", recordingId)
        .eq("session_id", sessionId)
        .maybeSingle();

      if (error) throw error;

      if (!recording) {
        return res.status(404).json({
          success: false,
          message: "Recording not found.",
        });
      }

      // Generate a temporary signed download URL (5 minutes).
      const { data, error: urlError } = await req.supabase.storage
        .from(BUCKET_NAME)
        .createSignedUrl(recording.file_path, 60 * 5, {
          download: recording.file_name,
        });

      if (urlError) throw urlError;

      return res.status(200).json({
        success: true,
        downloadUrl: data.signedUrl,
      });
    } catch (error) {
      console.error("Recording download error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to generate recording download link.",
      });
    }
  }
);

module.exports = router;
