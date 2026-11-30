/**
 * Socket Authentication Middleware
 * Verifies JWT tokens for WebSocket connections
 */

import cookie from "cookie";
import jwt from "jsonwebtoken";
import logger from "../utils/logger.js";

export const socketAuthMiddleware = (socket, next) => {
  let token = null;
  const cookies = socket.handshake.headers.cookie;
  let hasAccessCookie = false;
  
  // Try to get token from cookies first
  if (cookies) {
    const parsedCookies = cookie.parse(cookies);
    // Try both camelCase and snake_case cookie names
    token = parsedCookies.accessToken || parsedCookies.access_token;
    hasAccessCookie = Boolean(token);
  }

  token = token || socket.handshake.auth?.token;
  
  if (!token) {
    logger.warn({
      id: socket.id,
      hasAccessCookie,
      hasHandshakeToken: Boolean(socket.handshake.auth?.token),
      isIOS: /iPhone|iPad|iPod/i.test(socket.handshake.headers["user-agent"] || ""),
    }, "Socket authentication failed: no token provided");
    return next(new Error('Authentication required'));
  }

  jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, decoded) => {
    if (err) {
      logger.warn({ id: socket.id, error: err.message }, "⚠️  JWT verification failed");
      return next(new Error('Authentication failed'));
    }
    socket.user = decoded;
    logger.info({ id: socket.id, userId: decoded?.id }, "✅ Socket authenticated successfully");
    next();
  });
};
