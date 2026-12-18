
const express = require("express");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const { createClient } = require("@supabase/supabase-js");

require("dotenv").config();

const supabase = require("./config/supabase");
const adminSupabase = require("./config/adminSupabase");
const sessionRoutes = require("./routes/sessionRoutes");
const aiRoutes = require("./routes/aiRoutes");
const recordingRoutes = require("./routes/recordingRoutes");

const app = express();

const allowedOrigins = [
  "https://code-bridge-dh4m.vercel.app",
  "http://localhost:3000",
];

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
};

// Express middleware
app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));

app.use(express.json());

// Session management routes
app.use("/api/sessions", sessionRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/recordings", recordingRoutes);
// Create HTTP server
const httpServer = http.createServer(app);

// Initialize Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    credentials: true,
  },
});

// Basic API test
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "CodeBridge API is running!",
  });
});

// Supabase client initialization test
app.get("/api/supabase-test", (req, res) => {
  try {
    if (!supabase) {
      throw new Error("Supabase client not initialized");
    }

    res.json({
      success: true,
      message: "Supabase client initialized successfully!",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// Validate UUID session IDs
const SESSION_ID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Store latest code state and revision for each session
const sessionCodeStates = new Map();

// Update activity only when the session is still active.
// Returns false when the session has ended or the database update fails.
const touchSessionActivity = async (sessionId) => {
  try {
    const { data, error } = await adminSupabase
      .from("sessions")
      .update({
        last_activity_at: new Date().toISOString(),
      })
      .eq("id", sessionId)
      .eq("status", "active")
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("Session activity update error:", error.message);
      return false;
    }

    return Boolean(data);
  } catch (error) {
    console.error("Activity tracking error:", error.message);
    return false;
  }
};

// Socket.IO authentication middleware
io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("Authentication token required"));
    }

    // Verify Supabase access token
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser(token);

    if (error || !user) {
      return next(
        new Error("Invalid or expired authentication token")
      );
    }

    // Create authenticated Supabase client
    const userSupabase = createClient(
      process.env.SUPABASE_URL,
      process.env.SUPABASE_PUBLISHABLE_KEY,
      {
        global: {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );

    socket.data.user = user;
    socket.data.supabase = userSupabase;

    next();
  } catch (error) {
    console.error("Socket authentication error:", error.message);
    next(new Error("Socket authentication failed"));
  }
});

// Handle authenticated socket connections
io.on("connection", (socket) => {
  const userId = socket.data.user.id;

  console.log("====================================");
  console.log("Authenticated user connected:", userId);
  console.log("Socket ID:", socket.id);
  console.log("====================================");

  // Track sessions and participant roles
  socket.data.sessionRoles = new Map();

  // Validate that the authenticated user belongs to an active session
  // and has joined its Socket.IO room.
  const authorizeActiveSession = async (sessionId) => {
    if (
      typeof sessionId !== "string" ||
      !SESSION_ID_REGEX.test(sessionId)
    ) {
      return { success: false, message: "Invalid session ID." };
    }

    const userSupabase = socket.data.supabase;
    const { data: session, error: sessionError } = await userSupabase
      .from("sessions")
      .select("id, mentor_id, status")
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionError) throw sessionError;

    if (!session) {
      return {
        success: false,
        message: "Session not found or access denied.",
      };
    }

    const isMentor = session.mentor_id === userId;
    let isParticipant = false;

    if (!isMentor) {
      const { data: participant, error: participantError } =
        await userSupabase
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
      return {
        success: false,
        message: "You are not authorized for this session.",
      };
    }

    if (session.status !== "active") {
      return {
        success: false,
        status: session.status,
        message:
          session.status === "ended"
            ? "This session has ended."
            : "This session is not currently active.",
      };
    }

    if (!(await touchSessionActivity(sessionId))) {
      return {
        success: false,
        status: "ended",
        message: "This session is no longer active.",
      };
    }

    const roomName = `session:${sessionId}`;
    if (!socket.rooms.has(roomName)) {
      return {
        success: false,
        message: "You have not joined this session room.",
      };
    }

    return { success: true, session, roomName };
  };

  // ==========================================
  // JOIN SESSION ROOM
  // ==========================================

  socket.on("session:join", async (sessionId, callback) => {
    try {
      if (
        typeof sessionId !== "string" ||
        !SESSION_ID_REGEX.test(sessionId)
      ) {
        return callback?.({
          success: false,
          message: "Invalid session ID.",
        });
      }

      const userSupabase = socket.data.supabase;
      const { data: session, error: sessionError } = await userSupabase
        .from("sessions")
        .select("id, mentor_id, status")
        .eq("id", sessionId)
        .maybeSingle();

      if (sessionError) throw sessionError;

      if (!session) {
        return callback?.({
          success: false,
          message: "Session not found or access denied.",
        });
      }

      if (session.status !== "active") {
        return callback?.({
          success: false,
          status: session.status,
          message:
            session.status === "ended"
              ? "This session has already ended."
              : "This session is not currently active.",
        });
      }

      let role;

      if (session.mentor_id === userId) {
        role = "mentor";
      } else {
        const { data: participant, error: participantError } =
          await userSupabase
            .from("session_participants")
            .select("id")
            .eq("session_id", sessionId)
            .eq("user_id", userId)
            .is("left_at", null)
            .maybeSingle();

        if (participantError) throw participantError;

        if (!participant) {
          return callback?.({
            success: false,
            message: "You are not authorized for this session.",
          });
        }

        role = "student";
      }

      if (!(await touchSessionActivity(sessionId))) {
        return callback?.({
          success: false,
          status: "ended",
          message: "This session is no longer active.",
        });
      }

      const roomName = `session:${sessionId}`;
      await socket.join(roomName);
      socket.data.sessionRoles.set(sessionId, role);

      socket.to(roomName).emit("system:message", {
        sessionId,
        type: "participant_joined",
        content: `${role === "mentor" ? "Mentor" : "Student"} joined the session.`,
        created_at: new Date().toISOString(),
      });

      return callback?.({
        success: true,
        message: "Joined session successfully.",
        role,
        sessionId,
      });
    } catch (error) {
      console.error("Session join error:", error.message);
      return callback?.({
        success: false,
        message: "Unable to join session.",
      });
    }
  });


  // ==========================================
  // MANUAL SESSION END NOTIFICATION
  // ==========================================

  socket.on("session:end-notify", async (data, callback) => {
    try {
      const { sessionId } = data || {};

      if (
        typeof sessionId !== "string" ||
        !SESSION_ID_REGEX.test(sessionId)
      ) {
        return callback?.({
          success: false,
          message: "Invalid session ID.",
        });
      }

      // Verify that this user owns the session
      const { data: session, error } = await socket.data.supabase
        .from("sessions")
        .select("id, mentor_id, status, ended_at")
        .eq("id", sessionId)
        .maybeSingle();

      if (error) throw error;

      if (!session || session.mentor_id !== userId) {
        return callback?.({
          success: false,
          message: "Only the session mentor can end this session.",
        });
      }

      // The REST API must end the session first.
      if (session.status !== "ended") {
        return callback?.({
          success: false,
          message: "The session has not been ended yet.",
        });
      }

      const roomName = `session:${sessionId}`;

      // Notify all connected participants.
      io.to(roomName).emit("session:ended", {
        sessionId,
        reason: "mentor",
        message: "The mentor has ended this session.",
        endedAt: session.ended_at || new Date().toISOString(),
      });

      // Clear in-memory editor state.
      sessionCodeStates.delete(sessionId);

      // Remove all connected sockets from the session room.
      const roomSockets = await io.in(roomName).fetchSockets();

      for (const participantSocket of roomSockets) {
        participantSocket.data.sessionRoles?.delete(sessionId);
        await participantSocket.leave(roomName);
      }

      console.log("Session manually ended and room cleaned:", sessionId);

      return callback?.({
        success: true,
        message: "Session-ended notification sent successfully.",
      });

    } catch (error) {
      console.error("Manual session notification error:", error);

      return callback?.({
        success: false,
        message: "Unable to notify session participants.",
      });
    }
  });

  // ==========================================
  // CODE EDITOR: SYNCHRONIZE CODE CHANGES
  // ==========================================

  socket.on("code:change", async (data, callback) => {
    try {
      const { sessionId, code, language } = data || {};

      if (
        typeof sessionId !== "string" ||
        !SESSION_ID_REGEX.test(sessionId)
      ) {
        return callback?.({
          success: false,
          message: "Invalid session ID.",
        });
      }

      if (typeof code !== "string" || code.length > 200000) {
        return callback?.({
          success: false,
          message: "Invalid code content or code is too large.",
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
        return callback?.({
          success: false,
          message: "Unsupported programming language.",
        });
      }

      const userSupabase = socket.data.supabase;

      // Verify session and retrieve its status.
      const { data: session, error: sessionError } =
        await userSupabase
          .from("sessions")
          .select("id, mentor_id, status")
          .eq("id", sessionId)
          .maybeSingle();

      if (sessionError || !session) {
        return callback?.({
          success: false,
          message: "Session not found or access denied.",
        });
      }

      // Verify mentor membership.
      const isMentor = session.mentor_id === userId;

      // Verify active student membership.
      let isStudent = false;

      if (!isMentor) {
        const {
          data: participant,
          error: participantError,
        } = await userSupabase
          .from("session_participants")
          .select("id")
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .maybeSingle();

        if (participantError) {
          throw participantError;
        }

        isStudent = Boolean(participant);
      }

      if (!isMentor && !isStudent) {
        return callback?.({
          success: false,
          message: "You are not authorized to edit this session.",
        });
      }

      // Check expiry before checking room membership.
      if (session.status !== "active") {
        return callback?.({
          success: false,
          status: session.status,
          message:
            session.status === "ended"
              ? "This session has ended. Editing is disabled."
              : "This session is not currently active.",
        });
      }

      if (!(await touchSessionActivity(sessionId))) {
        return callback?.({
          success: false,
          status: "ended",
          message: "This session is no longer active. Editing is disabled.",
        });
      }

      const roomName = `session:${sessionId}`;

      if (!socket.rooms.has(roomName)) {
        return callback?.({
          success: false,
          message: "You are not authorized to edit this session.",
        });
      }

      const previousState = sessionCodeStates.get(sessionId);
      const revision = (previousState?.revision ?? 0) + 1;

      const updatedState = {
        sessionId,
        code,
        language,
        revision,
        userId,
        updatedAt: new Date().toISOString(),
      };

      sessionCodeStates.set(sessionId, updatedState);

      socket.to(roomName).emit("code:updated", updatedState);

      callback?.({
        success: true,
        message: "Code update accepted.",
        revision,
      });

    } catch (error) {
      console.error("Code synchronization error:", error.message);

      callback?.({
        success: false,
        message: "Unable to synchronize code.",
      });
    }
  });

  // ==========================================
  // WEBRTC: SEND SDP OFFER
  // ==========================================

  socket.on("rtc:offer", async (data, callback) => {
    try {
      const { sessionId, description } = data || {};

      const authorization = await authorizeActiveSession(sessionId);

      if (!authorization.success) {
        return callback?.({
          success: false,
          ...(authorization.status ? { status: authorization.status } : {}),
          message: authorization.message,
        });
      }

      if (
        !description ||
        description.type !== "offer" ||
        typeof description.sdp !== "string" ||
        description.sdp.length > 100000
      ) {
        return callback?.({
          success: false,
          message: "Invalid SDP offer.",
        });
      }

      const roomName = `session:${sessionId}`;

      const payload = {
        sessionId,
        fromUserId: userId,
        description,
      };

      console.log("WEBRTC OFFER RECEIVED:", {
        sessionId,
        fromUserId: userId,
      });

      // Send offer to the other session participant
      socket.to(roomName).emit("rtc:offer", payload);

      callback?.({
        success: true,
        message: "SDP offer sent successfully.",
      });
    } catch (error) {
      console.error("WebRTC offer error:", error.message);

      callback?.({
        success: false,
        message: "Unable to send SDP offer.",
      });
    }
  });

  // ==========================================
  // WEBRTC: SEND SDP ANSWER
  // ==========================================

  socket.on("rtc:answer", async (data, callback) => {
    try {
      const { sessionId, description } = data || {};

      const authorization = await authorizeActiveSession(sessionId);

      if (!authorization.success) {
        return callback?.({
          success: false,
          ...(authorization.status ? { status: authorization.status } : {}),
          message: authorization.message,
        });
      }

      if (
        !description ||
        description.type !== "answer" ||
        typeof description.sdp !== "string" ||
        description.sdp.length > 100000
      ) {
        return callback?.({
          success: false,
          message: "Invalid SDP answer.",
        });
      }

      const roomName = `session:${sessionId}`;

      const payload = {
        sessionId,
        fromUserId: userId,
        description,
      };

      console.log("WEBRTC ANSWER RECEIVED:", {
        sessionId,
        fromUserId: userId,
      });

      // Send answer to the other session participant
      socket.to(roomName).emit("rtc:answer", payload);

      callback?.({
        success: true,
        message: "SDP answer sent successfully.",
      });
    } catch (error) {
      console.error("WebRTC answer error:", error.message);

      callback?.({
        success: false,
        message: "Unable to send SDP answer.",
      });
    }
  });

  // ==========================================
  // WEBRTC: EXCHANGE ICE CANDIDATES
  // ==========================================

  socket.on("rtc:ice-candidate", async (data, callback) => {
    try {
      const { sessionId, candidate } = data || {};

      const authorization = await authorizeActiveSession(sessionId);

      if (!authorization.success) {
        return callback?.({
          success: false,
          ...(authorization.status ? { status: authorization.status } : {}),
          message: authorization.message,
        });
      }

      if (
        !candidate ||
        typeof candidate.candidate !== "string" ||
        candidate.candidate.length > 10000 ||
        (candidate.sdpMid !== null &&
          candidate.sdpMid !== undefined &&
          typeof candidate.sdpMid !== "string") ||
        (candidate.sdpMLineIndex !== null &&
          candidate.sdpMLineIndex !== undefined &&
          !Number.isInteger(candidate.sdpMLineIndex))
      ) {
        return callback?.({
          success: false,
          message: "Invalid ICE candidate.",
        });
      }

      const roomName = `session:${sessionId}`;

      const payload = {
        sessionId,
        fromUserId: userId,
        candidate,
      };

      // Relay candidate to the other participant
      socket.to(roomName).emit("rtc:ice-candidate", payload);

      callback?.({
        success: true,
        message: "ICE candidate sent successfully.",
      });
    } catch (error) {
      console.error("WebRTC ICE candidate error:", error.message);

      callback?.({
        success: false,
        message: "Unable to send ICE candidate.",
      });
    }
  });

  // ==========================================
  // WEBRTC: END VIDEO CALL
  // ==========================================

  socket.on("rtc:end-call", async (data, callback) => {
    try {
      const { sessionId } = data || {};

      const authorization = await authorizeActiveSession(sessionId);

      if (!authorization.success) {
        return callback?.({
          success: false,
          ...(authorization.status ? { status: authorization.status } : {}),
          message: authorization.message,
        });
      }

      const roomName = `session:${sessionId}`;

      const payload = {
        sessionId,
        fromUserId: userId,
        message: "The other participant ended the video call.",
        endedAt: new Date().toISOString(),
      };

      console.log("WEBRTC CALL ENDED:", {
        sessionId,
        fromUserId: userId,
      });

      socket.to(roomName).emit("rtc:call-ended", payload);

      callback?.({
        success: true,
        message: "Video call ended successfully.",
      });
    } catch (error) {
      console.error("WebRTC end-call error:", error.message);

      callback?.({
        success: false,
        message: "Unable to end the video call.",
      });
    }
  });

  // ==========================================
  // CHAT: LOAD MESSAGE HISTORY
  // ==========================================

  socket.on("chat:history", async (sessionId, callback) => {
    try {
      // Validate session ID
      if (
        typeof sessionId !== "string" ||
        !SESSION_ID_REGEX.test(sessionId)
      ) {
        return callback?.({
          success: false,
          message: "Invalid session ID.",
        });
      }

      const userSupabase = socket.data.supabase;

      // Verify that the session exists
      const { data: session, error: sessionError } =
        await userSupabase
          .from("sessions")
          .select("id, mentor_id")
          .eq("id", sessionId)
          .maybeSingle();

      if (sessionError || !session) {
        return callback?.({
          success: false,
          message: "Session not found or access denied.",
        });
      }

      // Check whether the authenticated user is the mentor
      const isMentor = session.mentor_id === userId;

      // Check whether the authenticated user is a participant
      let isStudent = false;

      if (!isMentor) {
        const {
          data: participant,
          error: participantError,
        } = await userSupabase
          .from("session_participants")
          .select("id")
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .maybeSingle();

        if (participantError) {
          throw participantError;
        }

        isStudent = Boolean(participant);
      }

      // Reject users who do not belong to this session
      if (!isMentor && !isStudent) {
        return callback?.({
          success: false,
          message: "You are not authorized to access this chat.",
        });
      }

      // Load previous messages without joining the session room
      const { data: messages, error: messagesError } =
        await userSupabase
          .from("messages")
          .select("id, session_id, sender_id, content, created_at")
          .eq("session_id", sessionId)
          .order("created_at", { ascending: true })
          .limit(100);

      if (messagesError) {
        throw messagesError;
      }

      callback?.({
        success: true,
        messages: messages || [],
      });

    } catch (error) {
      console.error("Chat history error:", error.message);

      callback?.({
        success: false,
        message: "Unable to load chat history.",
      });
    }
  });

  // ==========================================
  // CHAT: SEND MESSAGE
  // ==========================================

  socket.on("chat:send", async (data, callback) => {
    try {
      const { sessionId, content } = data || {};

      // Validate session ID
      if (
        typeof sessionId !== "string" ||
        !SESSION_ID_REGEX.test(sessionId)
      ) {
        return callback?.({
          success: false,
          message: "Invalid session ID.",
        });
      }

      // Validate message content
      if (typeof content !== "string" || !content.trim()) {
        return callback?.({
          success: false,
          message: "Message cannot be empty.",
        });
      }

      if (content.trim().length > 4000) {
        return callback?.({
          success: false,
          message: "Message cannot exceed 4000 characters.",
        });
      }

      const userSupabase = socket.data.supabase;

      // Verify session and retrieve its status
      const { data: session, error: sessionError } =
        await userSupabase
          .from("sessions")
          .select("id, mentor_id, status")
          .eq("id", sessionId)
          .maybeSingle();

      if (sessionError || !session) {
        return callback?.({
          success: false,
          message: "Session not found or access denied.",
        });
      }

      // Verify mentor membership
      const isMentor = session.mentor_id === userId;

      // Verify student membership
      let isStudent = false;

      if (!isMentor) {
        const {
          data: participant,
          error: participantError,
        } = await userSupabase
          .from("session_participants")
          .select("id")
          .eq("session_id", sessionId)
          .eq("user_id", userId)
          .maybeSingle();

        if (participantError) {
          throw participantError;
        }

        isStudent = Boolean(participant);
      }

      // Reject users who do not belong to this session
      if (!isMentor && !isStudent) {
        return callback?.({
          success: false,
          message: "You are not authorized to send messages in this session.",
        });
      }

      // Check session status before checking room membership
      if (session.status !== "active") {
        return callback?.({
          success: false,
          status: session.status,
          message:
            session.status === "ended"
              ? "This session has ended. New messages are disabled."
              : "This session is not currently active.",
        });
      }

      // Verify that the session is still active in the database
      if (!(await touchSessionActivity(sessionId))) {
        return callback?.({
          success: false,
          status: "ended",
          message: "This session has ended. New messages are disabled.",
        });
      }

      // Verify Socket.IO room membership
      const roomName = `session:${sessionId}`;

      if (!socket.rooms.has(roomName)) {
        return callback?.({
          success: false,
          message: "You are not authorized to send messages in this session.",
        });
      }

      // Save message in Supabase
      const { data: message, error } = await userSupabase
        .from("messages")
        .insert({
          session_id: sessionId,
          sender_id: userId,
          content: content.trim(),
        })
        .select("id, session_id, sender_id, content, created_at")
        .single();

      if (error) {
        throw error;
      }

      // Broadcast saved message
      io.to(roomName).emit("chat:receive", message);

      callback?.({
        success: true,
        message: "Message sent successfully.",
        data: message,
      });

    } catch (error) {
      console.error("Chat send error:", error.message);

      callback?.({
        success: false,
        message: "Unable to send message.",
      });
    }
  });

  // ==========================================
  // SYSTEM MESSAGE: PARTICIPANT DISCONNECT
  // ==========================================

  socket.on("disconnecting", (reason) => {
    console.log("====================================");
    console.log("DISCONNECTING EVENT RECEIVED");
    console.log("User ID:", userId);
    console.log("Socket ID:", socket.id);
    console.log("Reason:", reason);

    const trackedSessions = [
      ...(socket.data.sessionRoles || new Map()).entries(),
    ];

    console.log("SESSION ROLES:", trackedSessions);

    for (const [sessionId, role] of trackedSessions) {
      const roomName = `session:${sessionId}`;

      if (!socket.rooms.has(roomName)) {
        console.log(
          "Socket was not in session room. Skipping notification:",
          roomName
        );
        continue;
      }

      const participantName =
        role === "mentor" ? "Mentor" : "Student";

      const notification = {
        sessionId,
        type: "participant_left",
        content: `${participantName} left the session.`,
        created_at: new Date().toISOString(),
      };

      try {
        const remainingSockets = io.sockets.adapter.rooms.get(roomName);

        const remainingCount = Math.max(
          0,
          (remainingSockets?.size || 0) - 1
        );

        console.log("BROADCASTING LEAVE NOTIFICATION:", notification);
        console.log("Remaining participants:", remainingCount);

        socket.to(roomName).emit("system:message", notification);
      } catch (error) {
        console.error(
          "System leave notification error:",
          error.message
        );
      }
    }

    console.log("====================================");
  });

  // ==========================================
  // SOCKET DISCONNECTED
  // ==========================================

  socket.on("disconnect", (reason) => {
    console.log("User disconnected:", userId);
    console.log("Socket ID:", socket.id);
    console.log("Disconnect reason:", reason);
  });
});

// ==========================================
// HANDLE UNKNOWN API ROUTES
// ==========================================

app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found.",
  });
});

// ==========================================
// GLOBAL ERROR HANDLER
// ==========================================

app.use((error, req, res, next) => {
  console.error("Server error:", error.message);

  res.status(500).json({
    success: false,
    message: "Internal server error.",
  });
});

// ==========================================
// AUTOMATIC SESSION INACTIVITY TIMEOUT
// ==========================================

// User-selected 2-minute inactivity timeout.
// This applies to all active sessions and can be changed when required.
const SESSION_INACTIVITY_LIMIT = 30 * 60 * 1000;
const SESSION_CHECK_INTERVAL = 60 * 1000;

const expireInactiveSessions = async () => {
  try {
    const cutoffTime = new Date(
      Date.now() - SESSION_INACTIVITY_LIMIT
    ).toISOString();

    // Find active sessions with no recent activity.
    const { data: inactiveSessions, error } = await adminSupabase
      .from("sessions")
      .select("id")
      .eq("status", "active")
      .lt("last_activity_at", cutoffTime);

    if (error) {
      throw error;
    }

    for (const session of inactiveSessions || []) {
      const endedAt = new Date().toISOString();

      // Recheck the timestamp during the update to avoid
      // ending a session that became active in the meantime.
      const { data: endedSession, error: updateError } =
        await adminSupabase
          .from("sessions")
          .update({
            status: "ended",
            ended_at: endedAt,
          })
          .eq("id", session.id)
          .eq("status", "active")
          .lt("last_activity_at", cutoffTime)
          .select("id")
          .maybeSingle();

      if (updateError) {
        console.error(
          "Session expiry update error:",
          updateError.message
        );
        continue;
      }

      if (!endedSession) continue;

      const roomName = `session:${session.id}`;

      // Notify participants before removing them from the room.
      io.to(roomName).emit("session:ended", {
        sessionId: session.id,
        reason: "inactivity",
        message: "This session ended automatically due to inactivity.",
        endedAt,
      });

      // Clear the in-memory editor state for this session.
      sessionCodeStates.delete(session.id);

      // Remove connected sockets and their role tracking.
      const roomSockets = await io.in(roomName).fetchSockets();

      for (const participantSocket of roomSockets) {
        participantSocket.data.sessionRoles?.delete(session.id);
        await participantSocket.leave(roomName);
      }

      console.log("Session room cleaned up:", session.id);

      console.log(
        "Session automatically ended due to inactivity:",
        session.id
      );
    }
  } catch (error) {
    console.error(
      "Inactivity checker error:",
      error.message
    );
  }
};

// ==========================================
// START SERVER
// ==========================================

const PORT = process.env.PORT || 5000;

httpServer.listen(PORT, () => {
  console.log(`CodeBridge server running on port ${PORT}`);
  console.log("Socket.IO server initialized successfully!");
  console.log("Session management routes initialized!");
  console.log("WebRTC signaling events initialized!");

  setInterval(
    expireInactiveSessions,
    SESSION_CHECK_INTERVAL
  );

  console.log("2-minute inactivity test checker initialized!");
});
