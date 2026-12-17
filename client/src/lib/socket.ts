
import { io, type Socket } from "socket.io-client";
import { supabase } from "@/lib/supabase";

const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:5000";

let socket: Socket | null = null;
let socketToken: string | null = null;
let connectionPromise: Promise<Socket> | null = null;

// Wait for an existing socket to connect
const waitForConnection = (
  currentSocket: Socket
): Promise<Socket> => {
  if (currentSocket.connected) {
    return Promise.resolve(currentSocket);
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Socket connection timed out."));
    }, 15000);

    const handleConnect = () => {
      cleanup();
      resolve(currentSocket);
    };

    const handleError = (error: Error) => {
      cleanup();
      reject(error);
    };

    const cleanup = () => {
      clearTimeout(timeout);
      currentSocket.off("connect", handleConnect);
      currentSocket.off("connect_error", handleError);
    };

    currentSocket.once("connect", handleConnect);
    currentSocket.once("connect_error", handleError);
  });
};

// Authenticated connection
export const connectSocket = async (): Promise<Socket> => {
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error) {
    throw new Error(error.message);
  }

  if (!session?.access_token) {
    throw new Error("Please log in before connecting to CodeBridge.");
  }

  const token = session.access_token;

  // Reuse the existing connection for the same user
  if (socket && socketToken === token) {
    if (socket.connected) {
      return socket;
    }

    if (connectionPromise) {
      return connectionPromise;
    }

    connectionPromise = waitForConnection(socket).finally(() => {
      connectionPromise = null;
    });

    return connectionPromise;
  }

  // Disconnect an old user's socket before switching accounts
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
    socketToken = null;
    connectionPromise = null;
  }

  // Create a new authenticated socket
  const newSocket = io(SOCKET_URL, {
    autoConnect: false,
    auth: {
      token,
    },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1000,
  });

  socket = newSocket;
  socketToken = token;

  newSocket.connect();

  connectionPromise = waitForConnection(newSocket)
    .then(() => newSocket)
    .catch((connectionError) => {
      if (socket === newSocket) {
        newSocket.disconnect();
        socket = null;
        socketToken = null;
      }

      throw connectionError;
    })
    .finally(() => {
      if (socket === newSocket) {
        connectionPromise = null;
      }
    });

  return connectionPromise;
};

// Connection without an authentication token
export const createUnauthenticatedTestSocket = (): Socket => {
  return io(SOCKET_URL, {
    autoConnect: false,
    transports: ["websocket", "polling"],
  });
};

// Connection with a deliberately invalid token
export const createInvalidTokenTestSocket = (): Socket => {
  return io(SOCKET_URL, {
    autoConnect: false,
    auth: {
      token: "invalid.test.token",
    },
    transports: ["websocket", "polling"],
  });
};

// Disconnect the authenticated socket
export const disconnectSocket = () => {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
    socketToken = null;
    connectionPromise = null;
  }
};

// Get the current socket instance
export const getSocket = () => socket;
