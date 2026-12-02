import { getDb, nowIso } from '../../database/index.js';

/** Chuyển dòng DB sang đối tượng công khai — KHÔNG bao giờ chứa password_hash. */
export function toPublicAdmin(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    isActive: !!row.is_active,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const adminsRepository = {
  list() {
    return getDb().prepare('SELECT * FROM admins ORDER BY id').all();
  },

  findById(id) {
    return getDb().prepare('SELECT * FROM admins WHERE id = ?').get(id);
  },

  findByUsername(username) {
    return getDb().prepare('SELECT * FROM admins WHERE username = ? COLLATE NOCASE').get(username);
  },

  countActive() {
    return getDb().prepare('SELECT COUNT(*) FROM admins WHERE is_active = 1').pluck().get();
  },

  count() {
    return getDb().prepare('SELECT COUNT(*) FROM admins').pluck().get();
  },

  create({ username, displayName, passwordHash }) {
    const now = nowIso();
    const info = getDb()
      .prepare(
        `INSERT INTO admins (username, display_name, password_hash, is_active, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?)`,
      )
      .run(username, displayName, passwordHash, now, now);
    return this.findById(info.lastInsertRowid);
  },

  update(id, { username, displayName }) {
    getDb()
      .prepare('UPDATE admins SET username = ?, display_name = ?, updated_at = ? WHERE id = ?')
      .run(username, displayName, nowIso(), id);
    return this.findById(id);
  },

  setActive(id, isActive) {
    getDb().prepare('UPDATE admins SET is_active = ?, updated_at = ? WHERE id = ?').run(isActive ? 1 : 0, nowIso(), id);
    return this.findById(id);
  },

  setPassword(id, passwordHash) {
    getDb().prepare('UPDATE admins SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, nowIso(), id);
  },

  touchLogin(id) {
    getDb().prepare('UPDATE admins SET last_login_at = ? WHERE id = ?').run(nowIso(), id);
  },

  delete(id) {
    getDb().prepare('DELETE FROM admins WHERE id = ?').run(id);
  },
};
