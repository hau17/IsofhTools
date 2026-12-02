import { AppError } from './AppError.js';

export function parseId(value, label = 'ID') {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw AppError.badRequest(`${label} không hợp lệ.`, 'INVALID_ID');
  return n;
}

/** Lấy chuỗi bắt buộc, đã trim, kiểm tra độ dài. */
export function requiredString(body, field, label, { min = 1, max = 255, pattern, patternMessage } = {}) {
  const raw = body?.[field];
  if (typeof raw !== 'string' || raw.trim().length < min) {
    throw AppError.badRequest(`${label} là bắt buộc${min > 1 ? ` (tối thiểu ${min} ký tự)` : ''}.`, 'VALIDATION_ERROR', {
      field,
    });
  }
  const value = raw.trim();
  if (value.length > max) {
    throw AppError.badRequest(`${label} tối đa ${max} ký tự.`, 'VALIDATION_ERROR', { field });
  }
  if (pattern && !pattern.test(value)) {
    throw AppError.badRequest(patternMessage || `${label} không hợp lệ.`, 'VALIDATION_ERROR', { field });
  }
  return value;
}

export function optionalString(body, field, label, opts = {}) {
  const raw = body?.[field];
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) return undefined;
  return requiredString(body, field, label, opts);
}

export function optionalBoolean(body, field) {
  const raw = body?.[field];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'boolean') throw AppError.badRequest(`Trường ${field} phải là true/false.`, 'VALIDATION_ERROR');
  return raw;
}

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,50}$/;
