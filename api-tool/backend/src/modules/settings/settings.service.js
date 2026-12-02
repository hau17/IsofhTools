import { getDb, nowIso } from '../../database/index.js';
import { AppError } from '../../utils/AppError.js';

/**
 * Cấu hình hệ thống do Admin chỉnh trên giao diện (lưu bảng app_settings).
 * Mỗi khóa có giá trị mặc định và giới hạn hợp lệ.
 */
const DEFINITIONS = {
  'testPatients.maxConcurrentRuns': { default: 2, min: 1, max: 10, label: 'Số lượt chạy đồng thời tối đa' },
  'testPatients.maxQueuedRuns': { default: 20, min: 1, max: 200, label: 'Số lượt chờ tối đa trong hàng đợi' },
  'testPatients.maxPatientsPerRun': { default: 50, min: 1, max: 500, label: 'Số người bệnh tối đa mỗi lượt' },
  'testPatients.maxDelayMs': { default: 60000, min: 0, max: 600000, label: 'Delay tối đa giữa các request (ms)' },
  'testPatients.maxDepositAmount': { default: 100000000, min: 1000, max: 10000000000, label: 'Số tiền tạm ứng tối đa (VNĐ)' },
  'testPatients.runsPerMinute': { default: 5, min: 1, max: 100, label: 'Số lượt được tạo mỗi phút (mỗi phiên)' },
  'testPatients.historyRetentionDays': {
    default: 3,
    min: 3,
    max: 90,
    allowed: [3, 7, 30, 60, 90],
    label: 'Thời gian lưu lịch sử tạo NB test (ngày)',
  },
};

const isValid = (def, n) => Number.isSafeInteger(n) && n >= def.min && n <= def.max && (!def.allowed || def.allowed.includes(n));

export const TEST_PATIENT_KEYS = Object.keys(DEFINITIONS).filter((k) => k.startsWith('testPatients.'));

function readRaw(key) {
  return getDb().prepare('SELECT value FROM app_settings WHERE key = ?').pluck().get(key);
}

export function getSetting(key) {
  const def = DEFINITIONS[key];
  if (!def) throw new Error(`Khóa cấu hình không tồn tại: ${key}`);
  const raw = readRaw(key);
  if (raw === undefined) return def.default;
  const n = Number(raw);
  return isValid(def, n) ? n : def.default;
}

export function getTestPatientSettings() {
  const out = {};
  for (const key of TEST_PATIENT_KEYS) out[key.slice('testPatients.'.length)] = getSetting(key);
  return out;
}

export function describeTestPatientSettings() {
  return TEST_PATIENT_KEYS.map((key) => {
    const def = DEFINITIONS[key];
    return {
      key: key.slice('testPatients.'.length),
      label: def.label,
      min: def.min,
      max: def.max,
      ...(def.allowed ? { allowed: def.allowed } : {}),
      default: def.default,
      value: getSetting(key),
    };
  });
}

export function updateTestPatientSettings(body) {
  if (!body || typeof body !== 'object') throw AppError.badRequest('Dữ liệu cấu hình không hợp lệ.');
  const db = getDb();
  const upsert = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  const updates = [];
  for (const [shortKey, value] of Object.entries(body)) {
    const key = `testPatients.${shortKey}`;
    const def = DEFINITIONS[key];
    if (!def) throw AppError.badRequest(`Cấu hình "${shortKey}" không tồn tại.`, 'VALIDATION_ERROR');
    if (!isValid(def, value)) {
      const rule = def.allowed ? `một trong các giá trị ${def.allowed.join(' / ')}` : `số nguyên từ ${def.min} đến ${def.max}`;
      throw AppError.badRequest(`${def.label} phải là ${rule}.`, 'VALIDATION_ERROR', {
        field: shortKey,
      });
    }
    updates.push([key, String(value)]);
  }
  db.transaction(() => {
    for (const [key, value] of updates) upsert.run(key, value, nowIso());
  })();
  return describeTestPatientSettings();
}
