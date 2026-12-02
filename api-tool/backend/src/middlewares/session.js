import { config } from '../config/index.js';
import { createSession, findValidSession } from '../modules/auth/session.service.js';

export function cookieOptions(expiresAtIso) {
  return {
    httpOnly: true,
    secure: config.security.cookieSecure,
    sameSite: 'strict',
    path: '/',
    ...(expiresAtIso ? { expires: new Date(expiresAtIso) } : {}),
  };
}

function removePendingSessionCookie(res) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) return;
  const prefix = `${config.security.cookieName}=`;
  const kept = (Array.isArray(existing) ? existing : [existing]).filter((c) => !String(c).startsWith(prefix));
  if (kept.length) res.setHeader('Set-Cookie', kept);
  else res.removeHeader('Set-Cookie');
}

export function setSessionCookie(res, rawId, session) {
  removePendingSessionCookie(res);
  res.cookie(config.security.cookieName, rawId, cookieOptions(session.expiresAt));
}

export function clearSessionCookie(res) {
  removePendingSessionCookie(res);
  res.clearCookie(config.security.cookieName, cookieOptions());
}

/**
 * Nạp session (khách hoặc Admin) từ HttpOnly cookie vào `req.session`.
 * `req.ensureSession()` tạo session khách mới khi cần (ví dụ lần đầu gọi /api/auth/me).
 */
export function sessionMiddleware(req, res, next) {
  const rawId = req.cookies?.[config.security.cookieName];
  req.session = rawId ? findValidSession(rawId) : null;

  if (rawId && !req.session) clearSessionCookie(res);
  else if (rawId && req.session) setSessionCookie(res, rawId, req.session);

  req.ensureSession = () => {
    if (!req.session) {
      const { rawId: newId, session } = createSession();
      setSessionCookie(res, newId, session);
      req.session = session;
    }
    return req.session;
  };
  next();
}
