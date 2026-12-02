export const ENVIRONMENT_OPTIONS = [
  { value: 'UNKNOWN', label: 'Chưa xác định' },
  { value: 'DEV', label: 'DEV' },
  { value: 'TEST', label: 'TEST' },
  { value: 'UAT', label: 'UAT' },
  { value: 'PROD', label: 'PROD (không cho tạo NB test)' },
];

const PROD_PATTERN = /(^|[^a-z0-9])(prod|production|prd|live|that)($|[^a-z0-9])/i;

export const BLOCKED_SITE_KEYWORDS = ['his'];

/** Cụm từ cấm trong tên site / Base URL (khớp chuỗi con, không phân biệt hoa thường), hoặc null. */
export function findBlockedKeyword(name, baseUrl) {
  let urlText = String(baseUrl ?? '');
  try {
    const u = new URL(baseUrl);
    urlText = `${u.hostname}${u.pathname}`;
  } catch {
    /* giữ chuỗi gốc */
  }
  const text = `${name ?? ''} ${urlText}`.toLowerCase();
  return BLOCKED_SITE_KEYWORDS.find((k) => text.includes(k)) ?? null;
}

/** Site được phép hiện trong danh sách tạo NB test (lọc thêm phía giao diện; Backend vẫn chặn độc lập). */
export function isTestPatientSiteAllowed(site) {
  return ['DEV', 'TEST', 'UAT'].includes(site?.environment) && !findBlockedKeyword(site?.name, site?.baseUrl);
}

/** Cảnh báo sớm trên giao diện; Backend vẫn là nơi quyết định (có thêm PROD_URL_PATTERNS). */
export function urlLooksProd(baseUrl) {
  try {
    const u = new URL(baseUrl);
    return PROD_PATTERN.test(`${u.hostname}${u.pathname}`);
  } catch {
    return false;
  }
}
