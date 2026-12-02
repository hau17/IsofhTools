import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { migrations } from './migrations.js';

let db = null;

function runMigrations(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(database.prepare('SELECT version FROM schema_migrations').pluck().all());
  const insert = database.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)');

  let vacuum = false;
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    database.transaction(() => {
      database.exec(m.up);
      insert.run(m.version, m.name, new Date().toISOString());
    })();
    vacuum ||= !!m.vacuumAfter;
    logger.info('Đã áp dụng migration', { version: m.version, name: m.name });
  }
  if (vacuum && database.name !== ':memory:') database.exec('VACUUM');
}

/** Mở (hoặc tạo) database SQLite và chạy migration. `file` = ':memory:' dùng cho test. */
export function initDatabase(file = config.database.file) {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });

  db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('secure_delete = ON');
  runMigrations(db);
  return db;
}

export function getDb() {
  if (!db) throw new Error('Database chưa được khởi tạo. Gọi initDatabase() trước.');
  return db;
}

export function closeDatabase() {
  if (db) {
    db.close();
    db = null;
  }
}

export const nowIso = () => new Date().toISOString();
