import { config } from '../../config/index.js';

export const ENVIRONMENTS = ['DEV', 'TEST', 'UAT', 'PROD', 'UNKNOWN'];
export const TEST_ALLOWED_ENVIRONMENTS = ['DEV', 'TEST', 'UAT'];

const TOKEN_BOUNDARY = '(^|[^a-z0-9])';
const TOKEN_END = '($|[^a-z0-9])';

/** Dấu hiệu PROD trong Base URL (hostname/đường dẫn). Bổ sung bằng biến PROD_URL_PATTERNS. */
const PROD_TOKENS = ['prod', 'production', 'prd', 'live', 'that'];
const ENV_TOKENS = {
  DEV: ['dev', 'develop', 'development', 'local'],
  TEST: ['test', 'testing', 'qa', 'sit', 'stg', 'staging'],
  UAT: ['uat', 'demo', 'pilot'],
};

/** Cụm từ cấm trong tên site hoặc Base URL (so khớp chuỗi con, không phân biệt hoa thường). */
export const BLOCKED_SITE_KEYWORDS = ['his'];

/** Trả về cụm từ cấm đầu tiên xuất hiện trong tên site / hostname / đường dẫn Base URL, hoặc null. */
export function findBlockedKeyword(site) {
  let urlText = String(site?.base_url ?? '');
  try {
    const u = new URL(site.base_url);
    urlText = `${u.hostname}${u.pathname}`;
  } catch {
    /* giữ chuỗi gốc */
  }
  const text = `${site?.name ?? ''} ${urlText}`.toLowerCase();
  return BLOCKED_SITE_KEYWORDS.find((k) => text.includes(k)) ?? null;
}

function hasToken(text, token) {
  return new RegExp(`${TOKEN_BOUNDARY}${token}${TOKEN_END}`, 'i').test(text);
}

/** Đoán môi trường từ Base URL. Trả về 'PROD' | 'DEV' | 'TEST' | 'UAT' | null. */
export function guessEnvironmentFromUrl(baseUrl) {
  let text;
  try {
    const u = new URL(baseUrl);
    text = `${u.hostname}${u.pathname}`.toLowerCase();
  } catch {
    return null;
  }
  const extra = config.testPatients.prodUrlPatterns.map((p) => p.toLowerCase());
  if (extra.some((p) => text.includes(p)) || PROD_TOKENS.some((t) => hasToken(text, t))) return 'PROD';
  for (const [env, tokens] of Object.entries(ENV_TOKENS)) {
    if (tokens.some((t) => hasToken(text, t))) return env;
  }
  return null;
}

/**
 * Đánh giá site có đủ điều kiện tạo người bệnh test không.
 * Dùng chung cho Admin (cấp quyền) và cho mỗi lượt chạy (kiểm tra lại trước khi gọi SAKURA).
 */
export function assessTestPatientEligibility(site, { requirePermission = true } = {}) {
  const reasons = [];
  const urlGuess = guessEnvironmentFromUrl(site.base_url);
  const prodSuspected = urlGuess === 'PROD';

  if (site.environment === 'PROD') reasons.push('Site thuộc môi trường PROD — không được tạo dữ liệu test.');
  else if (site.environment === 'UNKNOWN' || !TEST_ALLOWED_ENVIRONMENTS.includes(site.environment)) {
    reasons.push('Chưa xác định môi trường của site. Admin cần chọn DEV / TEST / UAT và xác minh.');
  }
  if (prodSuspected) reasons.push('Base URL có dấu hiệu thuộc môi trường PROD — đã chặn cấp quyền.');
  const blockedKeyword = findBlockedKeyword(site);
  if (blockedKeyword) {
    reasons.push(`Tên site hoặc Base URL chứa cụm từ "${blockedKeyword}" — không được tạo người bệnh test.`);
  }
  if (urlGuess && urlGuess !== 'PROD' && TEST_ALLOWED_ENVIRONMENTS.includes(site.environment) && urlGuess !== site.environment) {
    reasons.push(`Base URL có dấu hiệu môi trường ${urlGuess} nhưng site khai báo ${site.environment}. Kiểm tra lại.`);
  }
  if (requirePermission) {
    if (!site.env_confirmed_at) reasons.push('Admin chưa xác minh môi trường của site.');
    if (!site.allow_test_patients) reasons.push('Site chưa được cấp quyền tạo người bệnh test.');
    if (site.is_locked) reasons.push('Site đang bị khóa.');
    if (!site.is_active) reasons.push('Site đang ngừng hoạt động.');
  }
  return { eligible: reasons.length === 0, reasons, urlGuess, prodSuspected, blockedKeyword };
}
