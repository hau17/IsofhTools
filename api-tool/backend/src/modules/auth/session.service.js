import { config } from '../../config/index.js';
import { getDb, nowIso } from '../../database/index.js';
import { randomToken, sha256 } from '../../services/crypto.service.js';
import { tokenStore } from '../site-auth/token.store.js';

const MINUTE = 60 * 1000;

function guestExpiry(now = Date.now()) {
  return new Date(now + config.security.guestSessionTtlMinutes * MINUTE).toISOString();
}

function adminExpiry(createdAtIso, now = Date.now()) {
  const idle = now + config.security.adminIdleTimeoutMinutes * MINUTE;
  const absolute = Date.parse(createdAtIso) + config.security.adminAbsoluteTimeoutMinutes * MINUTE;
  return new Date(Math.min(idle, absolute)).toISOString();
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    sessionIdHash: row.session_id_hash,
    csrfToken: row.csrf_token,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    admin: row.admin_id
      ? { id: row.admin_id, username: row.username, displayName: row.display_name, isActive: !!row.is_active }
      : null,
  };
}

/**
 * Tạo session mới. Trả về `rawId` (chỉ gửi cho trình duyệt qua cookie) và thông tin session.
 * Database chỉ lưu SHA-256 của session ID.
 */
export function createSession({ adminId = null } = {}) {
  const db = getDb();
  const rawId = randomToken(32);
  const createdAt = nowIso();
  const expiresAt = adminId ? adminExpiry(createdAt) : guestExpiry();
  const info = db
    .prepare(
      `INSERT INTO sessions (session_id_hash, admin_id, csrf_token, created_at, last_seen_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(sha256(rawId), adminId, randomToken(32), createdAt, createdAt, expiresAt);
  return { rawId, session: findById(info.lastInsertRowid) };
}

function findById(id) {
  const row = getDb()
    .prepare(
      `SELECT s.*, a.username, a.display_name, a.is_active
         FROM sessions s LEFT JOIN admins a ON a.id = s.admin_id
        WHERE s.id = ?`,
    )
    .get(id);
  return mapRow(row);
}

/**
 * Tìm session hợp lệ theo session ID thô từ cookie. Tự xóa session hết hạn hoặc
 * session của Admin đã bị khóa. Gia hạn thời gian hết hạn (sliding) khi còn hợp lệ.
 */
export function findValidSession(rawId) {
  if (!rawId || typeof rawId !== 'string' || rawId.length > 200) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT s.*, a.username, a.display_name, a.is_active
         FROM sessions s LEFT JOIN admins a ON a.id = s.admin_id
        WHERE s.session_id_hash = ?`,
    )
    .get(sha256(rawId));
  if (!row) return null;

  const now = Date.now();
  const adminRevoked = row.admin_id && !row.is_active;
  if (Date.parse(row.expires_at) <= now || adminRevoked) {
    destroySessionById(row.id);
    return null;
  }

  const newExpiry = row.admin_id ? adminExpiry(row.created_at, now) : guestExpiry(now);
  db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(
    new Date(now).toISOString(),
    newExpiry,
    row.id,
  );
  row.expires_at = newExpiry;
  return mapRow(row);
}

export function destroySessionById(id) {
  getDb().prepare('DELETE FROM sessions WHERE id = ?').run(id);
  tokenStore.clearSession(id);
}

/** Vô hiệu hóa toàn bộ session của một Admin (khi bị khóa, đổi mật khẩu...). */
export function destroySessionsForAdmin(adminId, { exceptSessionId = null } = {}) {
  const db = getDb();
  const ids = db
    .prepare('SELECT id FROM sessions WHERE admin_id = ? AND id IS NOT ?')
    .pluck()
    .all(adminId, exceptSessionId);
  for (const id of ids) destroySessionById(id);
  return ids.length;
}

export function cleanupExpiredSessions() {
  const db = getDb();
  const ids = db.prepare('SELECT id FROM sessions WHERE expires_at <= ?').pluck().all(nowIso());
  for (const id of ids) destroySessionById(id);
  db.prepare('DELETE FROM login_attempts WHERE (locked_until IS NULL OR locked_until <= ?) AND first_failed_at <= ?').run(
    nowIso(),
    new Date(Date.now() - config.security.loginWindowMinutes * MINUTE).toISOString(),
  );
  tokenStore.purgeExpired();
  return ids.length;
}

/** Dùng cho test: ép session hết hạn. */
export function expireSessionNow(id) {
  getDb().prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), id);
}
