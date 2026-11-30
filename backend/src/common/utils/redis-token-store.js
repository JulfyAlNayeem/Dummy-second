import jwt from 'jsonwebtoken';
import { getRedisClient } from '../../../config/redisClient.js';

const storeToken = async (res, token, userId, req) => {
  const redisClient = getRedisClient();
  const { access, refresh } = token;

  // Determine transport/protocol when deciding secure flag
  const isProduction = process.env.NODE_ENV === "production";
  const forwardedProto = (req && req.headers && req.headers['x-forwarded-proto']) || "";
  const proto = (req && req.protocol) || forwardedProto.split(',')[0]?.trim() || "http";
  const isHttps = String(proto).toLowerCase() === 'https';

  const accessCookieOptions = {
    httpOnly: true,
    // Only set Secure when in production AND the current request was over HTTPS
    secure: Boolean(isProduction && isHttps),
    sameSite: isProduction && isHttps ? "none" : "lax",
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: "/",
    domain: isProduction ? process.env.COOKIE_DOMAIN : undefined,
  };
  const refreshCookieOptions = {
    ...accessCookieOptions,
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };

  await redisClient.set(`access_token_${userId}`, access, { EX: 60 * 60 * 24 * 30 });
  await redisClient.set(`refresh_token_${userId}`, refresh, { EX: 60 * 60 * 24 * 7 });

  if (!res.headersSent) {
    res.cookie("access_token", access, accessCookieOptions);
    res.cookie("refresh_token", refresh, refreshCookieOptions);
    console.log('Auth cookies set:', {
      hasAccessCookie: Boolean(access),
      hasRefreshCookie: Boolean(refresh),
      accessCookieOptions,
      refreshCookieOptions,
    });
  } else {
    console.error("Headers already sent during storeToken");
  }
};

const getToken = async (req) => {
  const redisClient = getRedisClient();
  const cookies = req.cookies || {};
  const access_token = cookies.access_token || null;
  const refresh_token = cookies.refresh_token || null;
  console.log('Auth cookies received:', {
    hasAccessCookie: Boolean(access_token),
    hasRefreshCookie: Boolean(refresh_token),
  });

  if (!access_token) {
    return { access_token: null, refresh_token };
  }

  try {
    const decoded = jwt.verify(access_token, process.env.ACCESS_TOKEN_SECRET);
    const userId = decoded.id;

    const storedAccess = await redisClient.get(`access_token_${userId}`);
    const storedRefresh = await redisClient.get(`refresh_token_${userId}`);
    console.log('Auth tokens found in Redis:', {
      hasStoredAccessToken: Boolean(storedAccess),
      hasStoredRefreshToken: Boolean(storedRefresh),
    });

    return {
      access_token: storedAccess || access_token,
      refresh_token: storedRefresh || refresh_token
    };
  } catch (error) {
    console.warn("Access cookie verification failed:", { reason: error.name });
    return { access_token: null, refresh_token };
  }
};

const removeToken = async (res, req) => {
  const redisClient = getRedisClient();
  try {
    const { access_token, refresh_token } = req.cookies || {};
    if (!access_token && !refresh_token) {
      return;
    }

    let userId = null;
    if (access_token) {
      const decoded = jwt.decode(access_token);
      userId = decoded?.id;
    }

    if (userId) {
      await redisClient.del(`access_token_${userId}`);
      await redisClient.del(`refresh_token_${userId}`);
    }

    if (!res.headersSent) {
      res.clearCookie("access_token", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
        path: "/"
      });
      res.clearCookie("refresh_token", {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
        path: "/"
      });
    }
  } catch (error) {
    console.error("Error during logout:", { message: error.message, stack: error.stack });
    throw error;
  }
};

export { storeToken, getToken, removeToken };