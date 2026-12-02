import { getDb } from '../../database/index.js';
import { assertPasswordPolicy, hashPassword } from '../../services/password.service.js';
import { AppError } from '../../utils/AppError.js';
import { USERNAME_PATTERN } from '../../utils/validators.js';
import { destroySessionsForAdmin } from '../auth/session.service.js';
import { adminsRepository, toPublicAdmin } from './admins.repository.js';

function getOrThrow(id) {
  const admin = adminsRepository.findById(id);
  if (!admin) throw AppError.notFound('Không tìm thấy tài khoản Admin.');
  return admin;
}

function assertUsernameAvailable(username, exceptId = null) {
  const existing = adminsRepository.findByUsername(username);
  if (existing && existing.id !== exceptId) {
    throw AppError.conflict('Tên đăng nhập đã tồn tại.', 'USERNAME_TAKEN');
  }
}

export function validateUsername(username) {
  if (!USERNAME_PATTERN.test(username)) {
    throw AppError.badRequest(
      'Tên đăng nhập gồm 3–50 ký tự: chữ cái không dấu, chữ số, dấu chấm, gạch dưới hoặc gạch ngang.',
      'VALIDATION_ERROR',
      { field: 'username' },
    );
  }
}

export const adminsService = {
  list() {
    return adminsRepository.list().map(toPublicAdmin);
  },

  async create({ username, displayName, password }) {
    validateUsername(username);
    assertPasswordPolicy(password);
    assertUsernameAvailable(username);
    const passwordHash = await hashPassword(password);
    // Kiểm tra lại sau khi hash (hash tốn thời gian) để tránh tạo trùng đồng thời.
    assertUsernameAvailable(username);
    return toPublicAdmin(adminsRepository.create({ username, displayName, passwordHash }));
  },

  update(id, { username, displayName }) {
    const current = getOrThrow(id);
    const nextUsername = username ?? current.username;
    if (username !== undefined) validateUsername(username);
    assertUsernameAvailable(nextUsername, id);
    return toPublicAdmin(
      adminsRepository.update(id, { username: nextUsername, displayName: displayName ?? current.display_name }),
    );
  },

  lock(id, actorAdminId) {
    const db = getDb();
    return db.transaction(() => {
      const admin = getOrThrow(id);
      if (id === actorAdminId) {
        throw AppError.badRequest('Không thể tự khóa tài khoản đang đăng nhập.', 'CANNOT_LOCK_SELF');
      }
      if (!admin.is_active) return toPublicAdmin(admin);
      if (adminsRepository.countActive() <= 1) {
        throw AppError.badRequest('Không thể khóa Admin cuối cùng còn hoạt động.', 'LAST_ACTIVE_ADMIN');
      }
      const updated = adminsRepository.setActive(id, false);
      destroySessionsForAdmin(id);
      return toPublicAdmin(updated);
    })();
  },

  unlock(id) {
    getOrThrow(id);
    return toPublicAdmin(adminsRepository.setActive(id, true));
  },

  async resetPassword(id, password, { actorAdminId, actorSessionId } = {}) {
    getOrThrow(id);
    assertPasswordPolicy(password);
    adminsRepository.setPassword(id, await hashPassword(password));
    // Đăng xuất mọi nơi khác của tài khoản này; giữ session hiện tại nếu tự đổi mật khẩu.
    destroySessionsForAdmin(id, { exceptSessionId: id === actorAdminId ? actorSessionId : null });
    return toPublicAdmin(adminsRepository.findById(id));
  },

  delete(id, actorAdminId) {
    const db = getDb();
    db.transaction(() => {
      const admin = getOrThrow(id);
      if (id === actorAdminId) {
        throw AppError.badRequest('Không thể tự xóa tài khoản đang đăng nhập.', 'CANNOT_DELETE_SELF');
      }
      if (admin.is_active && adminsRepository.countActive() <= 1) {
        throw AppError.badRequest('Không thể xóa Admin cuối cùng còn hoạt động.', 'LAST_ACTIVE_ADMIN');
      }
      destroySessionsForAdmin(id);
      adminsRepository.delete(id);
    })();
  },
};
