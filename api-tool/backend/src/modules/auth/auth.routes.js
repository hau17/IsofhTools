import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { setSessionCookie } from '../../middlewares/session.js';
import { requiredString } from '../../utils/validators.js';
import { loginAdmin, logout, toSessionUser } from './auth.service.js';

export const authRouter = Router();

function sessionPayload(session) {
  return {
    authenticated: !!session.admin,
    user: toSessionUser(session),
    csrfToken: session.csrfToken,
    sessionExpiresAt: session.expiresAt,
  };
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 50,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Quá nhiều yêu cầu đăng nhập. Vui lòng thử lại sau.' } },
});

/** Trạng thái đăng nhập hiện tại + CSRF token. Tạo session khách nếu chưa có. */
authRouter.get('/me', (req, res) => {
  const session = req.ensureSession();
  res.set('Cache-Control', 'no-store');
  res.json(sessionPayload(session));
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const username = requiredString(req.body, 'username', 'Tên đăng nhập', { max: 50 });
  const password = requiredString(req.body, 'password', 'Mật khẩu', { max: 256 });
  const { rawId, session } = await loginAdmin({
    username,
    password,
    ip: req.ip,
    currentSessionId: req.session?.id,
  });
  setSessionCookie(res, rawId, session);
  res.set('Cache-Control', 'no-store');
  res.json(sessionPayload(session));
});

authRouter.post('/logout', (req, res) => {
  const { rawId, session } = logout(req.session?.id);
  setSessionCookie(res, rawId, session);
  res.set('Cache-Control', 'no-store');
  res.json(sessionPayload(session));
});
