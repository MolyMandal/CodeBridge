
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { connectSocket } from "@/lib/socket";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import type { Socket } from "socket.io-client";

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

interface SignalPayload {
  sessionId: string;
  fromUserId: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

interface EndCallPayload {
  sessionId: string;
  fromUserId: string;
  message: string;
  endedAt: string;
}

interface VideoCallProps {
  sessionId: string;
}

// Keep the closed-state check in a separate function.
// This prevents TypeScript from incorrectly narrowing a peer connection
// to `never` after asynchronous WebRTC operations.
function isPeerConnectionClosed(peer: RTCPeerConnection): boolean {
  return peer.signalingState === "closed" || peer.connectionState === "closed";
}

export default function VideoCall({ sessionId }: VideoCallProps) {
  const router = useRouter();
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const socketRef = useRef<Socket | null>(null);

  // Session recording refs. The canvas combines both videos into one track.
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recordingFrameRef = useRef<number | null>(null);
  const recordingAudioContextRef = useRef<AudioContext | null>(null);
  const recordingStartedAtRef = useRef<number | null>(null);
  const recordingDurationSecondsRef = useRef(0);

  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const makingOfferRef = useRef(false);
  const politeRef = useRef(false);

  // WebRTC recovery tracking
  const recoveryTimerRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryAnswerTimerRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryWaitingForStableRef = useRef(false);
  const recoveryAttemptsRef = useRef(0);
  const restartInProgressRef = useRef(false);
  const sessionEndedRef = useRef(false);

  const MAX_RECOVERY_ATTEMPTS = 2;

  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [micEnabled, setMicEnabled] = useState(false);
  const [mediaStarted, setMediaStarted] = useState(false);
  const [remoteVideoReady, setRemoteVideoReady] = useState(false);

  const [callStatus, setCallStatus] = useState("Connecting...");
  const [error, setError] = useState("");
  const [socketConnected, setSocketConnected] = useState(false);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [userRole, setUserRole] = useState<"mentor" | "student" | "unknown">("unknown");
  const [sessionActive, setSessionActive] = useState(false);
  const [startingSession, setStartingSession] = useState(false);
  const [endingSession, setEndingSession] = useState(false);

  // Recording UI state.
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);

  // Temporary camera and microphone notification
  const [mediaNotice, setMediaNotice] = useState("");
  const mediaNoticeTimerRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);

  // Show a notification and automatically hide it after 5 seconds.
  const showMediaNotice = (message: string) => {
    if (mediaNoticeTimerRef.current) {
      clearTimeout(mediaNoticeTimerRef.current);
    }

    setMediaNotice(message);

    mediaNoticeTimerRef.current = setTimeout(() => {
      setMediaNotice("");
      mediaNoticeTimerRef.current = null;
    }, 5000);
  };

  // ==========================================
  // SESSION RECORDING
  // ==========================================

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;

    if (recorder && recorder.state !== "inactive") {
      const startedAt = recordingStartedAtRef.current;
      recordingDurationSecondsRef.current = startedAt
        ? Math.max(1, Math.floor((Date.now() - startedAt) / 1000))
        : 0;
      recorder.stop();
    }

    if (recordingFrameRef.current !== null) {
      cancelAnimationFrame(recordingFrameRef.current);
      recordingFrameRef.current = null;
    }

    const audioContext = recordingAudioContextRef.current;
    if (audioContext && audioContext.state !== "closed") {
      void audioContext.close().catch((recordingError) => {
        console.error("Unable to close recording audio context:", recordingError);
      });
    }
    recordingAudioContextRef.current = null;
    recordingStartedAtRef.current = null;
    setIsRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    if (sessionEndedRef.current || isRecording) return;

    const localVideo = localVideoRef.current;
    const remoteVideo = remoteVideoRef.current;
    const localStream = localStreamRef.current;
    const remoteStream = remoteVideo?.srcObject;

    if (!mediaStarted || !localStream || !localVideo) {
      setError("Please enable your camera and microphone before recording.");
      return;
    }

    if (
  !remoteVideo ||
  !remoteVideoReady ||
  !(remoteStream instanceof MediaStream)
) {
  setError("Wait until the other participant's video is connected before recording.");
  return;
}

    if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) {
      setError("Recording is not supported by this browser. Please use a recent version of Chrome or Edge.");
      return;
    }

    let audioContext: AudioContext | null = null;

    try {
      setError("");

      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;
      recordingCanvasRef.current = canvas;

      const context = canvas.getContext("2d");
      if (!context) throw new Error("Unable to prepare the recording canvas.");

      // Draw both participant videos side by side into one video track.
      const drawParticipants = () => {
        context.fillStyle = "#171717";
        context.fillRect(0, 0, canvas.width, canvas.height);

        const drawVideo = (video: HTMLVideoElement, x: number, label: string) => {
          const panelWidth = canvas.width / 2;
          context.fillStyle = "#262626";
          context.fillRect(x, 0, panelWidth, canvas.height);

          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
              video.videoWidth > 0 && video.videoHeight > 0) {
            const scale = Math.max(panelWidth / video.videoWidth, canvas.height / video.videoHeight);
            const width = video.videoWidth * scale;
            const height = video.videoHeight * scale;
            context.save();
            context.beginPath();
            context.rect(x, 0, panelWidth, canvas.height);
            context.clip();
            context.drawImage(video, x + (panelWidth - width) / 2, (canvas.height - height) / 2, width, height);
            context.restore();
          } else {
            context.fillStyle = "#a3a3a3";
            context.font = "24px sans-serif";
            context.textAlign = "center";
            context.fillText("Camera unavailable", x + panelWidth / 2, canvas.height / 2);
          }

          context.fillStyle = "rgba(0, 0, 0, 0.65)";
          context.fillRect(x + 20, canvas.height - 58, 190, 38);
          context.fillStyle = "#ffffff";
          context.font = "18px sans-serif";
          context.textAlign = "left";
          context.fillText(label, x + 32, canvas.height - 33);
        };

        drawVideo(localVideo, 0, userRole === "mentor" ? "Mentor" : "Student");
        drawVideo(remoteVideo, canvas.width / 2, userRole === "mentor" ? "Student" : "Mentor");
        recordingFrameRef.current = requestAnimationFrame(drawParticipants);
      };

      drawParticipants();

      const recordingStream = canvas.captureStream(30);
      const audioTracks = new Map<string, MediaStreamTrack>();

      [...localStream.getAudioTracks(), ...remoteStream.getAudioTracks()].forEach((track) => {
        if (track.readyState === "live") audioTracks.set(track.id, track);
      });

      if (audioTracks.size > 0) {
        const AudioContextConstructor = window.AudioContext;
        audioContext = new AudioContextConstructor();
        await audioContext.resume();

        const destination = audioContext.createMediaStreamDestination();
        audioTracks.forEach((track) => {
          const source = audioContext!.createMediaStreamSource(new MediaStream([track]));
          source.connect(destination);
        });

        destination.stream.getAudioTracks().forEach((track) => recordingStream.addTrack(track));
        recordingAudioContextRef.current = audioContext;
      }

      const mimeType = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ].find((type) => MediaRecorder.isTypeSupported(type));

      const recorder = new MediaRecorder(
        recordingStream,
        mimeType ? { mimeType } : undefined
      );

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };

      recorder.onerror = (event) => {
        console.error("Session recording error:", event);
        setError("The recording encountered an error. Please stop and try again.");
      };

      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: "video/webm" });

        if (blob.size > 0) {
          const fileName = `CodeBridge-${sessionId}-${new Date()
            .toISOString()
            .replace(/[:.]/g, "-")}.webm`;
          const durationSeconds = recordingDurationSecondsRef.current;

          // Preserve the local download as a fallback.
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = fileName;
          document.body.appendChild(link);
          link.click();
          link.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);

          // Upload the same recording to the private Supabase bucket via the backend.
          void (async () => {
            try {
              showMediaNotice("Recording downloaded. Uploading to cloud...");

              const {
                data: { session: authSession },
                error: authError,
              } = await supabase.auth.getSession();

              if (authError) throw authError;
              if (!authSession?.access_token) {
                throw new Error("Please log in again to upload the recording.");
              }

              const apiUrl = process.env.NEXT_PUBLIC_SOCKET_URL;
              if (!apiUrl) throw new Error("Backend URL is not configured.");

              const formData = new FormData();
              formData.append("recording", blob, fileName);
              formData.append("durationSeconds", String(durationSeconds));

              const response = await fetch(
                `${apiUrl}/api/recordings/${sessionId}/upload`,
                {
                  method: "POST",
                  headers: {
                    Authorization: `Bearer ${authSession.access_token}`,
                  },
                  body: formData,
                }
              );

              const result = await response.json();
              if (!response.ok || !result.success) {
                throw new Error(result.message || "Recording upload failed.");
              }

              showMediaNotice("Recording saved to your device and cloud storage!");
            } catch (uploadError) {
              console.error("Recording upload error:", uploadError);
              setError(
                uploadError instanceof Error
                  ? `Cloud upload failed: ${uploadError.message} Your local recording is safe.`
                  : "Cloud upload failed. Your local recording is safe."
              );
            }
          })();
        } else {
          setError("The recording was empty. Please check that both participants' media was active.");
        }

        recordingStream.getTracks().forEach((track) => track.stop());
        mediaRecorderRef.current = null;
        recordingDurationSecondsRef.current = 0;
      };

      mediaRecorderRef.current = recorder;
      recordingDurationSecondsRef.current = 0;
      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setIsRecording(true);
      recorder.start(1000);
    } catch (recordingError) {
      console.error("Unable to start session recording:", recordingError);
      if (recordingFrameRef.current !== null) {
        cancelAnimationFrame(recordingFrameRef.current);
        recordingFrameRef.current = null;
      }
      if (audioContext && audioContext.state !== "closed") {
        void audioContext.close();
      }
      recordingAudioContextRef.current = null;
      setIsRecording(false);
      setError(recordingError instanceof Error ? recordingError.message : "Unable to start recording.");
    }
  }, [isRecording, mediaStarted, remoteVideoReady, sessionId, userRole]);

  useEffect(() => {
    if (!isRecording) return;

    const timer = window.setInterval(() => {
      const startedAt = recordingStartedAtRef.current;
      if (startedAt !== null) {
        setRecordingSeconds(Math.floor((Date.now() - startedAt) / 1000));
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [isRecording]);

  const formatRecordingTime = (totalSeconds: number) => {
    const hours = Math.floor(totalSeconds / 3600).toString().padStart(2, "0");
    const minutes = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, "0");
    const seconds = (totalSeconds % 60).toString().padStart(2, "0");
    return `${hours}:${minutes}:${seconds}`;
  };

  // ==========================================
  // CLEANUP CALL
  // ==========================================

  const cleanupCall = useCallback(() => {
    // Finalize an active recording before stopping camera/microphone tracks.
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      const startedAt = recordingStartedAtRef.current;
      recordingDurationSecondsRef.current = startedAt
        ? Math.max(1, Math.floor((Date.now() - startedAt) / 1000))
        : 0;
      mediaRecorderRef.current.stop();
    }
    if (recordingFrameRef.current !== null) {
      cancelAnimationFrame(recordingFrameRef.current);
      recordingFrameRef.current = null;
    }
    const recordingAudioContext = recordingAudioContextRef.current;
    if (recordingAudioContext && recordingAudioContext.state !== "closed") {
      void recordingAudioContext.close();
    }
    recordingAudioContextRef.current = null;
    recordingStartedAtRef.current = null;
    setIsRecording(false);

    // Clear any pending media notification timer.
    if (mediaNoticeTimerRef.current) {
      clearTimeout(mediaNoticeTimerRef.current);
      mediaNoticeTimerRef.current = null;
    }
    setMediaNotice("");

    const peer = peerConnectionRef.current;

    if (peer) {
      peer.ontrack = null;
      peer.onicecandidate = null;
      peer.onconnectionstatechange = null;
      peer.oniceconnectionstatechange = null;
      peer.onsignalingstatechange = null;

      peer.close();
      peerConnectionRef.current = null;
    }

    const stream = localStreamRef.current;

    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }

    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }

    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }

    pendingCandidatesRef.current = [];
    makingOfferRef.current = false;

    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }

    if (recoveryAnswerTimerRef.current) {
      clearTimeout(recoveryAnswerTimerRef.current);
      recoveryAnswerTimerRef.current = null;
    }

    recoveryAttemptsRef.current = 0;
    restartInProgressRef.current = false;
    recoveryWaitingForStableRef.current = false;

    setCameraEnabled(false);
    setMicEnabled(false);
    setMediaStarted(false);
    setRemoteVideoReady(false);
  }, []);

  // ==========================================
  // END CALL
  // ==========================================

  const endCall = useCallback(() => {
    if (sessionEndedRef.current) return;
    const socket = socketRef.current;

    if (socket?.connected) {
      socket.emit(
        "rtc:end-call",
        { sessionId: sessionId },
        (response: { success: boolean; message: string; status?: string }) => {
          if (sessionEndedRef.current) return;
          if (!response.success && !sessionEndedRef.current) {
            const expectedAfterExpiry =
              response.message?.toLowerCase().includes("not authorized") ||
              response.message?.toLowerCase().includes("already ended");

            if (!expectedAfterExpiry) {
              console.error(
                "End call notification failed:",
                response.message
              );
            }
          }
        }
      );
    }

    cleanupCall();
    setError("");
    setCallStatus("Call ended");
  }, [cleanupCall, sessionId]);

  // ==========================================
  // START CAMERA AND MICROPHONE
  // ==========================================

  const startMedia = useCallback(async () => {
    if (sessionEndedRef.current) return;

    try {
      setError("");

      if (localStreamRef.current) return;

      if (!navigator.mediaDevices?.getUserMedia) {
        setError(
          "Camera and microphone access is not supported by this browser or connection."
        );
        setCallStatus("Media access unavailable");
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });

      if (sessionEndedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      localStreamRef.current = stream;

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      setCameraEnabled(true);
      setMicEnabled(true);
      setMediaStarted(true);
      setCallStatus("Camera and microphone ready");
    } catch (err) {
      console.error("Media access error:", err);

      const mediaError = err as DOMException;

      if (mediaError.name === "NotAllowedError") {
        setError(
          "Camera or microphone permission was denied. Please allow access in your browser settings."
        );
      } else if (mediaError.name === "NotFoundError") {
        setError(
          "No camera or microphone was found. Please connect a device and try again."
        );
      } else if (mediaError.name === "NotReadableError") {
        setError(
          "Your camera or microphone may already be in use by another application."
        );
      } else if (mediaError.name === "OverconstrainedError") {
        setError(
          "Your camera or microphone does not support the requested settings."
        );
      } else {
        setError(
          "Unable to access your camera or microphone. Please try again."
        );
      }

      setCallStatus("Media access failed");
    }
  }, []);

  // ==========================================
  // PROCESS QUEUED ICE CANDIDATES
  // ==========================================

  const flushPendingCandidates = useCallback(async () => {
    const peer = peerConnectionRef.current;

    if (!peer?.remoteDescription) return;

    const pending = [...pendingCandidatesRef.current];
    pendingCandidatesRef.current = [];

    for (const candidate of pending) {
      try {
        await peer.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) {
        console.error("Unable to add queued ICE candidate:", err);
      }
    }
  }, []);

  // ==========================================
  // WEBRTC ICE RECOVERY
  // ==========================================

  const restartIceConnection = useCallback(async () => {
    if (sessionEndedRef.current) return;
    const peer = peerConnectionRef.current;
    const socket = socketRef.current;

    // Only the mentor initiates recovery.
    if (politeRef.current) return;

    if (
      !peer ||
      !socket?.connected ||
      restartInProgressRef.current ||
      recoveryAttemptsRef.current >= MAX_RECOVERY_ATTEMPTS
    ) {
      return;
    }

    if (peer.signalingState !== "stable") {
      console.log("Waiting for signaling state to become stable.");
      return;
    }

    try {
      restartInProgressRef.current = true;
      recoveryAttemptsRef.current += 1;

      setCallStatus(
        `Attempting connection recovery (${recoveryAttemptsRef.current}/${MAX_RECOVERY_ATTEMPTS})...`
      );
      setError("");

      // Request new ICE connectivity checks.
      peer.restartIce();

      const offer = await peer.createOffer({
        iceRestart: true,
      });

      if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

      await peer.setLocalDescription(offer);

      if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

      socket.emit(
        "rtc:offer",
        {
          sessionId: sessionId,
          description: peer.localDescription,
        },
        (response: { success: boolean; message: string; status?: string }) => {
          if (sessionEndedRef.current) return;
          if (!response.success) {
            console.error(
              "ICE restart offer failed:",
              response.message
            );
            setError("Unable to restart the video connection.");
            setCallStatus("Recovery attempt failed");
          }
        }
      );
    } catch (err) {
      if (!sessionEndedRef.current) {
        console.error("ICE recovery error:", err);
        setError("Unable to recover the video connection.");
        setCallStatus("Connection recovery failed");
      }
    } finally {
      restartInProgressRef.current = false;
    }
  }, [sessionId]);

  // ==========================================
  // CREATE PEER CONNECTION
  // ==========================================

  const createPeerConnection = useCallback((): RTCPeerConnection | null => {
    if (sessionEndedRef.current) return null;
    if (peerConnectionRef.current) {
      return peerConnectionRef.current;
    }

    const peer = new RTCPeerConnection(ICE_SERVERS);

    peerConnectionRef.current = peer;

    // Add local media tracks.
    localStreamRef.current?.getTracks().forEach((track) => {
      peer.addTrack(track, localStreamRef.current!);
    });

    // Receive remote media.
    peer.ontrack = (event) => {
      if (sessionEndedRef.current) return;

      if (remoteVideoRef.current && event.streams[0]) {
        remoteVideoRef.current.srcObject = event.streams[0];
        setRemoteVideoReady(true);
        setCallStatus("Connected · Video Call Active");
        setError("");
      }
    };

    // Send ICE candidates.
    peer.onicecandidate = (event) => {
      if (sessionEndedRef.current || !event.candidate) return;

      socketRef.current?.emit("rtc:ice-candidate", {
        sessionId: sessionId,
        candidate: event.candidate.toJSON(),
      });
    };

    // Monitor WebRTC connection state.
    peer.onconnectionstatechange = () => {
      if (sessionEndedRef.current) return;
      console.log("WebRTC connection state:", peer.connectionState);

      switch (peer.connectionState) {
        case "new":
          setCallStatus("Waiting for connection...");
          break;

        case "connecting":
          setCallStatus("Connecting video call...");
          setError("");
          break;

        case "connected":
          setCallStatus("Connected · Video Call Active");
          setError("");
          break;

        case "disconnected":
          setCallStatus("Video connection interrupted");
          setError(
            "The connection was interrupted. Waiting for the connection to recover."
          );
          break;

        case "failed":
          setCallStatus("Connection failed");
          setError(
            "Unable to establish the video connection. Please end the call and try again."
          );
          break;

        case "closed":
          setCallStatus("Call ended");
          break;

        default:
          break;
      }
    };

    // Monitor ICE connection state.
    peer.oniceconnectionstatechange = () => {
      if (sessionEndedRef.current) return;
      const state = peer.iceConnectionState;

      console.log("ICE connection state:", state);

      if (state === "connected" || state === "completed") {
        if (recoveryTimerRef.current) {
          clearTimeout(recoveryTimerRef.current);
          recoveryTimerRef.current = null;
        }

        recoveryAttemptsRef.current = 0;
        restartInProgressRef.current = false;

        setCallStatus("Connected · Video Call Active");
        setError("");
      }

      if (state === "disconnected") {
        setCallStatus("Network connection interrupted");
        setError("Connection interrupted. Waiting for recovery...");

        // Give temporary network interruptions time to recover.
        if (!recoveryTimerRef.current) {
          recoveryTimerRef.current = setTimeout(() => {
            recoveryTimerRef.current = null;

            if (
              peerConnectionRef.current === peer &&
              peer.iceConnectionState === "disconnected"
            ) {
              void restartIceConnection();
            }
          }, 5000);
        }
      }

      if (state === "failed") {
        setCallStatus("Network connection failed");
        setError("Attempting to restore the video connection...");

        if (recoveryTimerRef.current) {
          clearTimeout(recoveryTimerRef.current);
          recoveryTimerRef.current = null;
        }

        void restartIceConnection();
      }
    };

    return peer;
  }, [restartIceConnection, sessionId]);

  // ==========================================
  // START VIDEO CALL
  // ==========================================

  const startCall = useCallback(async () => {
    if (sessionEndedRef.current) {
      setCallStatus("Session ended");
      return;
    }
    const socket = socketRef.current;

    if (!socket?.connected) {
      setError("Socket is not connected. Please wait and try again.");
      setCallStatus("Server connection unavailable");
      return;
    }

    if (!localStreamRef.current) {
      setError("Please start your camera before starting the call.");
      return;
    }

    if (peerConnectionRef.current) {
      setError(
        "A call connection already exists. End it before starting another."
      );
      return;
    }

    try {
      setError("");
      setCallStatus("Creating video call...");

      const peer = createPeerConnection();
      if (!peer || sessionEndedRef.current) return;

      makingOfferRef.current = true;

      const offer = await peer.createOffer();
      if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

      await peer.setLocalDescription(offer);
      if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

      socket.emit(
        "rtc:offer",
        {
          sessionId: sessionId,
          description: peer.localDescription,
        },
        (response: { success: boolean; message: string; status?: string }) => {
          if (sessionEndedRef.current) return;

          if (!response.success) {
            setError(response.message);
            setCallStatus("Unable to start call");
          } else {
            setCallStatus("Calling participant...");
          }
        }
      );
    } catch (err) {
      console.error("Offer creation error:", err);
      setError("Unable to start the video call. Please try again.");
      setCallStatus("Call initiation failed");
    } finally {
      makingOfferRef.current = false;
    }
  }, [createPeerConnection, sessionId]);

  // ==========================================
  // INITIALIZE SOCKET AND WEBRTC LISTENERS
  // ==========================================

  useEffect(() => {
    let mounted = true;
    let currentSocket: Socket | null = null;

    // Handle incoming offer.
    const handleOffer = async (data: SignalPayload) => {
      if (!mounted || sessionEndedRef.current || data.sessionId !== sessionId) return;

      try {
        const peer = createPeerConnection();
        if (!peer || sessionEndedRef.current) return;

        const isPolite = politeRef.current;

        const offerCollision =
          makingOfferRef.current ||
          peer.signalingState !== "stable";

        if (offerCollision && !isPolite) {
          console.log("Ignoring colliding offer.");
          return;
        }

        await peer.setRemoteDescription(
          new RTCSessionDescription(data.description!)
        );

        if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

        await flushPendingCandidates();

        if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

        const answer = await peer.createAnswer();

        if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

        await peer.setLocalDescription(answer);

        if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

        currentSocket?.emit(
          "rtc:answer",
          {
            sessionId: sessionId,
            description: peer.localDescription,
          },
          (response: { success: boolean; message: string }) => {
              if (sessionEndedRef.current) return;
            if (!response.success) {
              setError(response.message);
              setCallStatus("Unable to send call answer");
            }
          }
        );

        setCallStatus("Answer sent · Connecting...");
      } catch (err) {
        if (sessionEndedRef.current) return;
        console.error("Offer handling error:", err);
        setError("Unable to process the incoming call.");
        setCallStatus("Call setup failed");
      }
    };

    // Handle incoming answer.
    const handleAnswer = async (data: SignalPayload) => {
      if (!mounted || sessionEndedRef.current || data.sessionId !== sessionId) return;

      try {
        const peer = peerConnectionRef.current;

        if (!peer || peer.signalingState !== "have-local-offer") {
          return;
        }

        await peer.setRemoteDescription(
          new RTCSessionDescription(data.description!)
        );

        if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

        await flushPendingCandidates();

        if (sessionEndedRef.current || isPeerConnectionClosed(peer)) return;

        setCallStatus("Answer received · Connecting...");
        setError("");
      } catch (err) {
        if (sessionEndedRef.current) return;
        console.error("Answer handling error:", err);
        setError("Unable to process the call answer.");
        setCallStatus("Call answer failed");
      }
    };

    // Handle incoming ICE candidate.
    const handleIceCandidate = async (data: SignalPayload) => {
      if (
        !mounted ||
        sessionEndedRef.current ||
        data.sessionId !== sessionId ||
        !data.candidate
      ) {
        return;
      }

      const peer = peerConnectionRef.current;

      if (!peer) {
        return;
      }

      try {
        if (peer.remoteDescription) {
          await peer.addIceCandidate(
            new RTCIceCandidate(data.candidate)
          );
        } else {
          pendingCandidatesRef.current.push(data.candidate);
        }
      } catch (err) {
        if (sessionEndedRef.current) return;
        console.error("ICE candidate error:", err);
        setError("Unable to process a network connection candidate.");
      }
    };

    // Handle the other participant joining or leaving the session.
const handleParticipantStatus = (data: {
  sessionId: string;
  type: "participant_joined" | "participant_left";
  content: string;
  created_at: string;
}) => {
  if (!mounted || sessionEndedRef.current || data.sessionId !== sessionId) return;

  if (data.type === "participant_left") {
    console.log("Other participant left:", data.content);

    // Close only the video connection.
    // Keep our own camera and microphone running.
    const peer = peerConnectionRef.current;

    if (peer) {
      peer.ontrack = null;
      peer.onicecandidate = null;
      peer.onconnectionstatechange = null;
      peer.oniceconnectionstatechange = null;
      peer.onsignalingstatechange = null;

      peer.close();
      peerConnectionRef.current = null;
    }

    // Clear remote video.
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }

    pendingCandidatesRef.current = [];
    makingOfferRef.current = false;

    // Clear recovery timers.
    if (recoveryTimerRef.current) {
      clearTimeout(recoveryTimerRef.current);
      recoveryTimerRef.current = null;
    }

    if (recoveryAnswerTimerRef.current) {
      clearTimeout(recoveryAnswerTimerRef.current);
      recoveryAnswerTimerRef.current = null;
    }

    recoveryAttemptsRef.current = 0;
    restartInProgressRef.current = false;
    recoveryWaitingForStableRef.current = false;

    setRemoteVideoReady(false);
    setCallStatus("Other participant is offline");
    setError("The other participant left the session.");
  }

  if (data.type === "participant_joined") {
    console.log("Other participant joined:", data.content);

    setCallStatus("Other participant is online · Ready for a call");
    setError("");
  }
};

    // Handle the entire CodeBridge session ending (including inactivity timeout).
    const handleSessionEnded = (data: {
      sessionId: string;
      reason?: string;
      message?: string;
      endedAt?: string;
    }) => {
      if (!mounted || sessionEndedRef.current || data.sessionId !== sessionId) return;

      console.log("CodeBridge session ended:", data);

      // This is permanent for this mounted session workspace.
      sessionEndedRef.current = true;
      setSessionEnded(true);
      setSessionActive(false);
      setSocketConnected(false);

      // Stop local camera/microphone, close peer connection,
      // clear video elements and cancel recovery timers.
      cleanupCall();

      setError("");
      setCallStatus("Session ended");

      // Redirect students to their dashboard when the mentor ends the session.
      if (politeRef.current) {
        router.replace("/student/dashboard?sessionEnded=1");
      }
    };

    // Handle remote participant ending call.
    const handleRemoteCallEnded = (data: EndCallPayload) => {
      if (!mounted || sessionEndedRef.current || data.sessionId !== sessionId) return;

      console.log("Remote participant ended the call:", data);

      cleanupCall();

      setError("");
      setCallStatus("Other participant ended the call");
    };

    // Socket connection lost.
    const handleSocketDisconnect = (reason: string) => {
      if (!mounted) return;

      console.log("Socket disconnected:", reason);

      if (sessionEndedRef.current) {
        setSocketConnected(false);
        return;
      }

      setSocketConnected(false);
      setCallStatus("Server connection interrupted");
      setError(
        "Connection to the CodeBridge server was interrupted. Trying to reconnect..."
      );
    };

    // Socket reconnected.
    const handleSocketConnect = () => {
      if (!mounted) return;

      if (sessionEndedRef.current) {
        setSocketConnected(false);
        setCallStatus("Session ended");
        return;
      }

      console.log("Socket connected:", currentSocket?.id);

      setSocketConnected(true);
      setError("");
      setCallStatus("Server connected. Ready for video call.");

      // Rejoin the session after reconnecting.
      currentSocket?.emit(
        "session:join",
        sessionId,
        (response: {
          success: boolean;
          message: string;
          role?: string;
          status?: string;
        }) => {
          if (!mounted) return;

          if (!response.success) {
  const isEnded =
    response.status === "ended" ||
    response.message?.toLowerCase().includes("already ended");

  if (isEnded) {
    sessionEndedRef.current = true;
    setSessionEnded(true);
    setSocketConnected(false);
    cleanupCall();
    setError("");
    setCallStatus("Session ended");
    return;
  }

  setSessionActive(false);
  setCallStatus(response.status === "scheduled" ? "Waiting for mentor to start the session" : "Session access denied");
  setError(response.message);
  return;
}

          setSessionActive(true);
          if (response.role === "mentor" || response.role === "student") {
            setUserRole(response.role);
          }
          politeRef.current = response.role === "student";

          setCallStatus(
            `Connected · ${response.role} ready for video call`
          );
        }
      );
    };

    // Load the authenticated user's role for mentor-only session controls.
    const loadUserRole = async () => {
      try {
        const { data: { user }, error: userError } = await supabase.auth.getUser();
        if (userError) throw userError;
        if (!user) return;

        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", user.id)
          .maybeSingle();

        if (profileError) throw profileError;
        if (mounted && (profile?.role === "mentor" || profile?.role === "student")) {
          setUserRole(profile.role);
        }
      } catch (roleError) {
        console.error("Unable to load session user role:", roleError);
      }
    };

    void loadUserRole();

    // Initialize connection.
    const initialize = async () => {
      try {
        setCallStatus("Connecting to CodeBridge server...");

        const socket = await connectSocket();

        if (!mounted) return;

        currentSocket = socket;
        socketRef.current = socket;

        socket.on("rtc:offer", handleOffer);
        socket.on("rtc:answer", handleAnswer);
        socket.on("rtc:ice-candidate", handleIceCandidate);
        socket.on("rtc:call-ended", handleRemoteCallEnded);
        socket.on("session:ended", handleSessionEnded);
        socket.on("system:message", handleParticipantStatus);

        socket.on("disconnect", handleSocketDisconnect);
        socket.on("connect", handleSocketConnect);

        if (socket.connected) {
          handleSocketConnect();
        }
      } catch (err) {
        if (!mounted) return;

        console.error("Socket initialization error:", err);

        setSocketConnected(false);
        setCallStatus("Connection failed");

        setError(
          err instanceof Error
            ? err.message
            : "Unable to connect to the CodeBridge server."
        );
      }
    };

    initialize();

    return () => {
      mounted = false;

      if (currentSocket) {
        currentSocket.off("rtc:offer", handleOffer);
        currentSocket.off("rtc:answer", handleAnswer);
        currentSocket.off("rtc:ice-candidate", handleIceCandidate);
        currentSocket.off("rtc:call-ended", handleRemoteCallEnded);
        currentSocket.off("session:ended", handleSessionEnded);
        currentSocket.off("system:message", handleParticipantStatus);

        currentSocket.off("disconnect", handleSocketDisconnect);
        currentSocket.off("connect", handleSocketConnect);
      }

      cleanupCall();
      socketRef.current = null;
    };
  }, [
    createPeerConnection,
    flushPendingCandidates,
    cleanupCall,
    sessionId,
    router,
  ]);

  // ==========================================
  // START BACKEND SESSION (MENTOR ONLY)
  // ==========================================

  const startSession = async () => {
    if (userRole !== "mentor" || startingSession || sessionEndedRef.current) return;

    setStartingSession(true);
    setError("");

    try {
      const { data: { session: authSession }, error: authError } =
        await supabase.auth.getSession();
      if (authError) throw authError;
      if (!authSession?.access_token) throw new Error("Please log in again.");

      const apiUrl = process.env.NEXT_PUBLIC_SOCKET_URL;
      if (!apiUrl) throw new Error("Backend URL is not configured.");

      const response = await fetch(`${apiUrl}/api/sessions/start/${sessionId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${authSession.access_token}` },
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to start session.");
      }

      // Join the Socket.IO room now that the backend session is active.
      const socket = socketRef.current;
      if (!socket?.connected) throw new Error("Server connection is unavailable. Please try again.");

      await new Promise<void>((resolve, reject) => {
        socket.emit("session:join", sessionId, (joinResult: { success: boolean; message: string; role?: string }) => {
          if (!joinResult.success) {
            reject(new Error(joinResult.message || "Unable to join the active session."));
            return;
          }
          if (joinResult.role === "mentor" || joinResult.role === "student") {
            setUserRole(joinResult.role);
          }
          politeRef.current = joinResult.role === "student";
          resolve();
        });
      });

      setSessionActive(true);
      await startMedia();
    } catch (startError) {
      console.error("Start session error:", startError);
      setError(startError instanceof Error ? startError.message : "Unable to start session.");
    } finally {
      setStartingSession(false);
    }
  };

  // ==========================================
  // END ENTIRE SESSION (MENTOR ONLY)
  // ==========================================

  const endSession = async () => {
    if (userRole !== "mentor" || endingSession || sessionEndedRef.current) return;
    const confirmed = window.confirm("Are you sure you want to end this entire CodeBridge session? The student will lose access to live collaboration.");
    if (!confirmed) return;

    setEndingSession(true);
    setError("");

    try {
      const { data: { session: authSession }, error: authError } =
        await supabase.auth.getSession();
      if (authError) throw authError;
      if (!authSession?.access_token) throw new Error("Please log in again.");

      const apiUrl = process.env.NEXT_PUBLIC_SOCKET_URL;
      if (!apiUrl) throw new Error("Backend URL is not configured.");

      const response = await fetch(`${apiUrl}/api/sessions/end/${sessionId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${authSession.access_token}` },
      });
      const result = await response.json();
      if (!response.ok || !result.success) {
        throw new Error(result.message || "Unable to end session.");
      }

      // Notify the student and clean the Socket.IO room on the server.
      const socket = socketRef.current;
      if (socket?.connected) {
        await new Promise<void>((resolve) => {
          socket.emit("session:end-notify", { sessionId }, () => resolve());
          window.setTimeout(resolve, 2500);
        });
      }

      sessionEndedRef.current = true;
      setSessionEnded(true);
      setSessionActive(false);
      cleanupCall();
      router.replace("/mentor/dashboard");
    } catch (endError) {
      console.error("End session error:", endError);
      setError(endError instanceof Error ? endError.message : "Unable to end session.");
    } finally {
      setEndingSession(false);
    }
  };

  // Students retry joining while waiting for the mentor to activate the session.
  // Once the mentor starts it, the student joins the Socket.IO room automatically.
  useEffect(() => {
    if (
      userRole !== "student" ||
      !socketConnected ||
      sessionActive ||
      sessionEnded
    ) {
      return;
    }

    const retryJoin = () => {
      const socket = socketRef.current;
      if (!socket?.connected) return;

      socket.emit(
        "session:join",
        sessionId,
        (response: { success: boolean; message: string; role?: string }) => {
          if (!response.success || sessionEndedRef.current) return;

          setSessionActive(true);
          if (response.role === "mentor" || response.role === "student") {
            setUserRole(response.role);
          }
          politeRef.current = response.role === "student";
          setCallStatus("Session active · Ready for video call");
          setError("");
        }
      );
    };

    retryJoin();
    const retryTimer = window.setInterval(retryJoin, 3000);

    return () => window.clearInterval(retryTimer);
  }, [userRole, socketConnected, sessionActive, sessionEnded, sessionId]);

  // ==========================================
  // CAMERA TOGGLE
  // ==========================================

  const toggleCamera = () => {
    if (sessionEndedRef.current) return;
    const track = localStreamRef.current?.getVideoTracks()[0];

    if (!track) return;

    track.enabled = !track.enabled;
    setCameraEnabled(track.enabled);

    showMediaNotice(
      track.enabled ? "Camera turned on!" : "Camera turned off!"
    );
  };

  // ==========================================
  // MICROPHONE TOGGLE
  // ==========================================

  const toggleMic = () => {
    if (sessionEndedRef.current) return;
    const track = localStreamRef.current?.getAudioTracks()[0];

    if (!track) return;

    track.enabled = !track.enabled;
    setMicEnabled(track.enabled);

    showMediaNotice(
      track.enabled ? "Microphone unmuted!" : "Microphone muted!"
    );
  };

  // ==========================================
  // UI
  // ==========================================

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#171717] p-3 text-white sm:p-4">

      {/* Header */}
      <div className="mb-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-medium tracking-wider text-orange-400">
              CODEBRIDGE WORKSPACE
            </p>

            <h2 className="mt-1 text-lg font-bold">
              Video Call
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                !sessionEnded && socketConnected ? "bg-green-500" : "bg-red-500"
              }`}
            />

            <span className="text-xs text-neutral-300">
              {sessionEnded ? "Session ended" : socketConnected ? "Connected" : "Disconnected"}
            </span>
          </div>
        </div>

        <p className="mt-1 text-xs text-neutral-400">
          {callStatus}
        </p>
      </div>

      {/* Video Panels */}
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">

        {/* Local Video */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-neutral-700 bg-[#262626]">
          <div className="shrink-0 border-b border-neutral-700 px-2 py-2">
            <h3 className="text-xs font-semibold sm:text-sm">
              My Camera
            </h3>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />

            {!mediaStarted && (
              <p className="absolute text-center text-xs text-neutral-400">
                Camera not started
              </p>
            )}
          </div>
        </div>

        {/* Remote Video */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-neutral-700 bg-[#262626]">
          <div className="shrink-0 border-b border-neutral-700 px-2 py-2">
            <h3 className="text-xs font-semibold sm:text-sm">
              Other Participant
            </h3>
          </div>

          <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />

            {!remoteVideoReady && (
            <p className="absolute text-center text-xs text-neutral-400">
              Waiting for participant...
            </p>
          )}
          </div>
        </div>
      </div>

      {sessionEnded && (
        <div className="mt-3 shrink-0 rounded-lg border border-red-500/40 bg-red-500/10 p-3">
          <p className="text-sm font-semibold text-red-400">
            This CodeBridge session has ended.
          </p>
          <p className="mt-1 text-xs text-neutral-300">
            The video call has been stopped and camera/microphone access has been released.
          </p>
        </div>
      )}

      {/* Session and Video Controls */}
      <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2">
        {!sessionEnded && userRole === "mentor" && !sessionActive && (
          <button
            onClick={startSession}
            disabled={!socketConnected || startingSession}
            className="rounded-lg bg-orange-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {startingSession ? "Starting Session..." : "Start Session"}
          </button>
        )}

        {!sessionEnded && userRole === "student" && !sessionActive && (
          <p className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-3 py-2 text-xs text-yellow-300">
            Waiting for the mentor to start the session...
          </p>
        )}

        {!sessionEnded && sessionActive && !mediaStarted && (
          <button
            onClick={startMedia}
            disabled={!socketConnected}
            className="rounded-lg bg-orange-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Enable Camera & Microphone
          </button>
        )}

        {mediaStarted && !sessionEnded && (
          <>
            <button
              onClick={startCall}
              disabled={!socketConnected || !!peerConnectionRef.current}
              className="rounded-lg bg-green-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Start Call
            </button>

            <button
              onClick={toggleCamera}
              className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                cameraEnabled
                  ? "border-neutral-600 text-white hover:bg-neutral-700"
                  : "border-red-500/50 bg-red-500/10 text-red-400 hover:bg-red-500/20"
              }`}
            >
              {cameraEnabled ? "Camera Off" : "Camera On"}
            </button>

            <button
              onClick={toggleMic}
              className={`rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                micEnabled
                  ? "border-neutral-600 text-white hover:bg-neutral-700"
                  : "border-red-500/50 bg-red-500/10 text-red-400 hover:bg-red-500/20"
              }`}
            >
              {micEnabled ? "Mute" : "Unmute"}
            </button>

            <button
              onClick={endCall}
              className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-red-700"
            >
              End Call
            </button>

            {!isRecording ? (
              <button
                onClick={() => void startRecording()}
                disabled={!remoteVideoReady || sessionEnded}
                className="rounded-lg border border-red-500/50 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                title={!remoteVideoReady ? "Wait for the other participant's video to connect" : "Record both participants"}
              >
                ● Start Recording
              </button>
            ) : (
              <button
                onClick={stopRecording}
                className="rounded-lg bg-red-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-red-700"
              >
                ■ Stop Recording · {formatRecordingTime(recordingSeconds)}
              </button>
            )}
          </>
        )}

        {!sessionEnded && userRole === "mentor" && (
          <button
            onClick={endSession}
            disabled={endingSession}
            className="rounded-lg border border-red-500 bg-red-600/10 px-4 py-2 text-xs font-semibold text-red-300 transition hover:bg-red-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {endingSession ? "Ending Session..." : "End Session"}
          </button>
        )}
      </div>

      {isRecording && (
        <div className="mt-2 flex shrink-0 items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
          <span className="text-xs font-semibold text-red-300">Recording both participants</span>
          <span className="ml-auto font-mono text-xs text-red-200">{formatRecordingTime(recordingSeconds)}</span>
        </div>
      )}

      {/* Camera and Microphone Notification */}
      {mediaNotice && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2 shrink-0 rounded-lg border border-green-500/30 bg-green-500/10 p-3"
        >
          <p className="text-sm font-medium text-green-400">
            {mediaNotice}
          </p>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="mt-2 max-h-16 shrink-0 overflow-y-auto rounded-lg border border-red-500/30 bg-red-500/10 p-2">
          <p className="text-xs text-red-400">
            {error}
          </p>
        </div>
      )}

    </div>
  );
}
