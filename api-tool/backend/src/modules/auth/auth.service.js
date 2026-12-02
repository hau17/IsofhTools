import { verifyDummy, verifyPassword } from '../../services/password.service.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { adminsRepository } from '../admins/admins.repository.js';
import { clearFailures, getLockRemainingSeconds, recordFailure } from './login-attempts.service.js';
import { createSession, destroySessionById } from './session.service.js';

const INVALID_CREDENTIALS = 'Tên đăng nhập hoặc mật khẩu không đúng.';

export function toSessionUser(session) {
  if (!session?.admin) return null;
  return { id: session.admin.id, username: session.admin.username, displayName: session.admin.displayName, role: 'admin' };
}

/**
 * Xác thực Admin. Thành công → hủy session cũ (chống session fixation) và tạo session Admin mới.
 */
export async function loginAdmin({ username, password, ip, currentSessionId }) {
  const lockSeconds = getLockRemainingSeconds(username, ip);
  if (lockSeconds > 0) {
    const minutes = Math.ceil(lockSeconds / 60);
    throw AppError.tooMany(
      `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau khoảng ${minutes} phút.`,
      'LOGIN_RATE_LIMITED',
    );
  }

  const admin = adminsRepository.findByUsername(username);
  const valid = admin ? await verifyPassword(admin.password_hash, password) : await verifyDummy(password);

  if (!valid) {
    recordFailure(username, ip);
    logger.warn('Đăng nhập Admin thất bại', { username, ip });
    throw AppError.unauthorized(INVALID_CREDENTIALS, 'INVALID_CREDENTIALS');
  }
  if (!admin.is_active) {
    logger.warn('Tài khoản Admin bị khóa cố gắng đăng nhập', { username, ip });
    throw AppError.forbidden('Tài khoản đã bị khóa. Vui lòng liên hệ Admin khác.', 'ACCOUNT_LOCKED');
  }

  clearFailures(username, ip);
  adminsRepository.touchLogin(admin.id);
  if (currentSessionId) destroySessionById(currentSessionId);
  const created = createSession({ adminId: admin.id });
  logger.info('Admin đăng nhập', { adminId: admin.id, ip });
  return created;
}

/** Đăng xuất: hủy session hiện tại và cấp session khách mới để tiếp tục dùng GET API. */
export function logout(currentSessionId) {
  if (currentSessionId) destroySessionById(currentSessionId);
  return createSession();
}
