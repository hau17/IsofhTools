import { config } from '../config/index.js';
import { safeEqual } from '../services/crypto.service.js';
import { AppError } from '../utils/AppError.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function originAllowed(req) {
  const origin = req.get('origin');
  if (!origin) return true; // Không có Origin (vd. curl cùng máy) — vẫn phải qua kiểm tra token bên dưới.
  if (config.server.allowedOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === req.get('host');
  } catch {
    return false;
  }
}

/**
 * Chống CSRF theo hai lớp:
 *  1. Cookie session SameSite=Strict + kiểm tra header Origin.
 *  2. Synchronizer token: mọi request thay đổi dữ liệu phải gửi header `X-CSRF-Token`
 *     khớp với token gắn với session ở backend.
 */
export function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  if (!originAllowed(req)) {
    return next(AppError.forbidden('Nguồn gửi request không hợp lệ.', 'INVALID_ORIGIN'));
  }
  const token = req.get('x-csrf-token');
  if (!req.session || !token || !safeEqual(token, req.session.csrfToken)) {
    return next(
      AppError.forbidden('Phiên làm việc không hợp lệ hoặc đã hết hạn. Vui lòng tải lại trang.', 'CSRF_INVALID'),
    );
  }
  next();
}
