import argon2 from 'argon2';
import { config } from '../config/index.js';
import { AppError } from '../utils/AppError.js';

const HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB — khuyến nghị OWASP
  timeCost: 2,
  parallelism: 1,
};

let dummyHashPromise = null;

export function hashPassword(plain) {
  return argon2.hash(plain, HASH_OPTIONS);
}

export async function verifyPassword(hash, plain) {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/** Chạy verify giả khi tài khoản không tồn tại để tránh lộ thông tin qua thời gian phản hồi. */
export async function verifyDummy(plain) {
  if (!dummyHashPromise) dummyHashPromise = argon2.hash('dummy-password-for-timing', HASH_OPTIONS);
  await verifyPassword(await dummyHashPromise, plain);
  return false;
}

export function assertPasswordPolicy(password) {
  if (typeof password !== 'string') throw AppError.badRequest('Mật khẩu không hợp lệ.', 'INVALID_PASSWORD');
  const min = config.security.passwordMinLength;
  if (password.length < min) {
    throw AppError.badRequest(`Mật khẩu phải có ít nhất ${min} ký tự.`, 'WEAK_PASSWORD');
  }
  if (password.length > 256) {
    throw AppError.badRequest('Mật khẩu quá dài (tối đa 256 ký tự).', 'INVALID_PASSWORD');
  }
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(password)).length;
  if (classes < 3) {
    throw AppError.badRequest(
      'Mật khẩu cần có ít nhất 3 trong 4 nhóm: chữ thường, chữ hoa, chữ số, ký tự đặc biệt.',
      'WEAK_PASSWORD',
    );
  }
}
