import { getDb, nowIso } from '../../database/index.js';
import { assessTestPatientEligibility } from '../test-patients/environment.js';

export function siteStatus(row) {
  if (row.is_locked) return 'locked';
  if (!row.is_active) return 'inactive';
  return 'active';
}

export const isSiteUsable = (row) => !!row && !!row.is_active && !row.is_locked;

/** Dữ liệu site cho Admin — KHÔNG chứa mật khẩu API (kể cả dạng mã hóa). */
export function toAdminSite(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    loginPath: row.login_path,
    getPathPrefix: row.get_path_prefix,
    username: row.username,
    hasPassword: !!row.encrypted_password,
    isDefault: !!row.is_default,
    isActive: !!row.is_active,
    isLocked: !!row.is_locked,
    status: siteStatus(row),
    environment: row.environment,
    allowTestPatients: !!row.allow_test_patients,
    envConfirmedAt: row.env_confirmed_at,
    testPatientEligible: assessTestPatientEligibility(row).eligible,
    prodSuspected: assessTestPatientEligibility(row, { requirePermission: false }).prodSuspected,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Dữ liệu site tối thiểu cho chức năng GET API (Guest). */
export function toToolSite(row) {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    getPathPrefix: row.get_path_prefix,
    isDefault: !!row.is_default,
  };
}

export const sitesRepository = {
  list() {
    return getDb().prepare('SELECT * FROM sites ORDER BY name COLLATE NOCASE').all();
  },

  listUsable() {
    return getDb()
      .prepare('SELECT * FROM sites WHERE is_active = 1 AND is_locked = 0 ORDER BY is_default DESC, name COLLATE NOCASE')
      .all();
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM sites WHERE id = ?').get(id);
  },

  findByName(name) {
    return getDb().prepare('SELECT * FROM sites WHERE name = ? COLLATE NOCASE').get(name);
  },

  count() {
    return getDb().prepare('SELECT COUNT(*) FROM sites').pluck().get();
  },

  create(data) {
    const now = nowIso();
    const info = getDb()
      .prepare(
        `INSERT INTO sites (name, base_url, login_path, get_path_prefix, username, encrypted_password,
                            is_default, is_active, is_locked, environment, created_at, updated_at)
         VALUES (@name, @baseUrl, @loginPath, @getPathPrefix, @username, @encryptedPassword,
                 0, @isActive, @isLocked, @environment, @now, @now)`,
      )
      .run({ ...data, isActive: data.isActive ? 1 : 0, isLocked: data.isLocked ? 1 : 0, now });
    return this.findById(info.lastInsertRowid);
  },

  update(id, data) {
    getDb()
      .prepare(
        `UPDATE sites SET name = @name, base_url = @baseUrl, login_path = @loginPath,
                          get_path_prefix = @getPathPrefix, username = @username,
                          encrypted_password = @encryptedPassword, environment = @environment, updated_at = @now
          WHERE id = @id`,
      )
      .run({ ...data, id, now: nowIso() });
    return this.findById(id);
  },

  /** Thu hồi quyền tạo NB test và xóa xác minh môi trường (khi Base URL/môi trường thay đổi). */
  revokeTestPatientPermission(id) {
    getDb()
      .prepare('UPDATE sites SET allow_test_patients = 0, env_confirmed_at = NULL, env_confirmed_by = NULL WHERE id = ?')
      .run(id);
    return this.findById(id);
  },

  setFlag(id, column, value) {
    if (!['is_active', 'is_locked'].includes(column)) throw new Error('Cột không hợp lệ');
    getDb().prepare(`UPDATE sites SET ${column} = ?, updated_at = ? WHERE id = ?`).run(value ? 1 : 0, nowIso(), id);
    return this.findById(id);
  },

  setDefault(id) {
    const db = getDb();
    db.transaction(() => {
      db.prepare('UPDATE sites SET is_default = 0 WHERE is_default = 1').run();
      db.prepare('UPDATE sites SET is_default = 1, updated_at = ? WHERE id = ?').run(nowIso(), id);
    })();
    return this.findById(id);
  },

  delete(id) {
    getDb().prepare('DELETE FROM sites WHERE id = ?').run(id);
  },
};
