import jwt from "jsonwebtoken";
import { getToken, removeToken, storeToken } from "../src/common/utils/redis-token-store.js";
import User from "../src/common/models/userModel.js";

const getAuthRequestDetails = (req) => {
  const authorization = req.headers.authorization || "";
  const userAgent = req.headers["user-agent"] || "";

  return {
    method: req.method,
    path: (req.originalUrl || req.url).split("?")[0],
    origin: req.get("origin") || null,
    isIOS: /iPhone|iPad|iPod/i.test(userAgent),
    hasAccessCookie: Boolean(req.cookies?.accessToken || req.cookies?.access_token),
    hasRefreshCookie: Boolean(req.cookies?.refreshToken || req.cookies?.refresh_token),
    hasAuthorizationHeader: Boolean(authorization),
    authorizationScheme: authorization.split(/\s+/, 1)[0] || null,
  };
};

const isLogin = async (req, res, next) => {
  try {
    // First try to get token from cookies (preferred, more secure)
    const cookieToken = req.cookies?.accessToken || req.cookies?.access_token;
    let token = cookieToken;
    let tokenSource = cookieToken ? "cookie" : null;
    // Fallback to Authorization header for backwards compatibility
    if (!token) {
      const authHeader = req.headers["authorization"];
      if (authHeader && authHeader.startsWith("Bearer ")) {
        token = authHeader.split(" ")[1];
        tokenSource = "bearer";
      }
    }

    if (!token) {
      console.warn("[auth] rejected request: no token provided", getAuthRequestDetails(req));
      return res.status(401).json({ message: "Unauthorized: No token provided." });
    }

    try {
      const decoded = jwt.verify(token, process.env.ACCESS_TOKEN_SECRET);

      const user = await User.findById(decoded.id).select(
        "-password -device_tokens -two_factor_auth.secret"
      );
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      req.user = user;
      return next();
    } catch (err) {
      console.warn("[auth] rejected request: token verification failed", {
        ...getAuthRequestDetails(req),
        tokenSource,
        reason: err.name,
      });
      if (err.name === "TokenExpiredError") {
        return res.status(401).json({ message: "Unauthorized: Token expired" });
      }
      return res.status(401).json({ message: "Unauthorized: Invalid token" });
    }
  } catch (error) {
    console.error("Middleware Error:", error);
    return res.status(500).json({ message: "Internal server error." });
  }
};

export default isLogin;


const isLogout = async (req, res, next) => {
  try {
    // Clear tokens and session
    await removeToken(res, req);
    req.session.destroy((err) => {
      if (err) console.error("Session destroy error:", { message: err.message, stack: err.stack });
    });
    next();
  } catch (error) {
    console.error("isLogout error:", { message: error.message, stack: error.stack });
    next(); // Never block login
  }
};


export { isLogin, isLogout };