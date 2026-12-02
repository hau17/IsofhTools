import { config } from '../../config/index.js';
import { getDb } from '../../database/index.js';

const MINUTE = 60 * 1000;

/**
 * Giới hạn đăng nhập sai theo hai khóa độc lập: tên đăng nhập và địa chỉ IP.
 * Vượt quá LOGIN_MAX_ATTEMPTS lần trong LOGIN_WINDOW_MINUTES phút → khóa LOGIN_LOCK_MINUTES phút.
 */
function keysFor(username, ip) {
  return [`user:${String(username || '').toLowerCase()}`, `ip:${ip || 'unknown'}`];
}

/** Trả về số giây còn bị khóa (0 nếu không bị khóa). */
export function getLockRemainingSeconds(username, ip) {
  const db = getDb();
  const now = Date.now();
  let maxRemaining = 0;
  for (const key of keysFor(username, ip)) {
    const row = db.prepare('SELECT locked_until FROM login_attempts WHERE attempt_key = ?').get(key);
    if (row?.locked_until) {
      const remaining = Math.ceil((Date.parse(row.locked_until) - now) / 1000);
      if (remaining > maxRemaining) maxRemaining = remaining;
    }
  }
  return maxRemaining;
}

export function recordFailure(username, ip) {
  const db = getDb();
  const now = Date.now();
  const { loginMaxAttempts, loginWindowMinutes, loginLockMinutes } = config.security;

  db.transaction(() => {
    for (const key of keysFor(username, ip)) {
      const row = db.prepare('SELECT * FROM login_attempts WHERE attempt_key = ?').get(key);
      const windowExpired = !row || Date.parse(row.first_failed_at) + loginWindowMinutes * MINUTE <= now;
      const lockExpired = row?.locked_until && Date.parse(row.locked_until) <= now;

      if (!row) {
        db.prepare('INSERT INTO login_attempts (attempt_key, fail_count, first_failed_at) VALUES (?, 1, ?)').run(
          key,
          new Date(now).toISOString(),
        );
        continue;
      }
      const count = windowExpired || lockExpired ? 1 : row.fail_count + 1;
      const firstFailed = windowExpired || lockExpired ? new Date(now).toISOString() : row.first_failed_at;
      // Nhiều người dùng có thể chung một IP (NAT/VPN) nên ngưỡng theo IP cao hơn.
      const threshold = key.startsWith('ip:') ? loginMaxAttempts * 4 : loginMaxAttempts;
      const lockedUntil = count >= threshold ? new Date(now + loginLockMinutes * MINUTE).toISOString() : null;
      db.prepare(
        'UPDATE login_attempts SET fail_count = ?, first_failed_at = ?, locked_until = ? WHERE attempt_key = ?',
      ).run(count, firstFailed, lockedUntil, key);
    }
  })();
}

export function clearFailures(username, ip) {
  const db = getDb();
  // Chỉ xóa bộ đếm theo tài khoản; bộ đếm theo IP giữ nguyên để không bị lách bằng tài khoản hợp lệ.
  db.prepare('DELETE FROM login_attempts WHERE attempt_key = ?').run(keysFor(username, ip)[0]);
}
