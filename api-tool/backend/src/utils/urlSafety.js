import dns from 'node:dns';
import net from 'node:net';
import ipaddr from 'ipaddr.js';
import { config } from '../config/index.js';
import { AppError } from './AppError.js';

const MAX_RELATIVE_URL_LENGTH = 2048;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;

/** Loại IP luôn bị chặn: link-local (169.254.x — metadata cloud), unspecified, multicast, broadcast... */
const ALWAYS_BLOCKED_RANGES = new Set(['unspecified', 'linkLocal', 'multicast', 'broadcast', 'reserved', 'carrierGradeNat']);

/** Kiểm tra một địa chỉ IP có được phép làm đích request hay không. */
export function isIpAllowed(ip) {
  let addr;
  try {
    addr = ipaddr.parse(ip);
  } catch {
    return false;
  }
  if (addr.kind() === 'ipv6' && addr.isIPv4MappedAddress()) addr = addr.toIPv4Address();
  const range = addr.range();
  if (ALWAYS_BLOCKED_RANGES.has(range)) return false;
  if (range === 'loopback') return config.security.allowLoopbackSites;
  return true;
}

function isBlockedHostname(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return !config.security.allowLoopbackSites;
  if (h === 'metadata.google.internal') return true;
  const bare = h.replace(/^\[|\]$/g, '');
  if (net.isIP(bare)) return !isIpAllowed(bare);
  return false;
}

/**
 * Chuẩn hóa Base URL do Admin nhập: chỉ http/https, không chứa thông tin đăng nhập,
 * query hoặc fragment; không trỏ tới localhost / link-local.
 */
export function normalizeBaseUrl(input) {
  let url;
  try {
    url = new URL(String(input).trim());
  } catch {
    throw AppError.badRequest('Domain / Base URL không hợp lệ. Ví dụ: https://test.example.com', 'INVALID_BASE_URL');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw AppError.badRequest('Base URL chỉ hỗ trợ giao thức http hoặc https.', 'INVALID_BASE_URL');
  }
  if (url.username || url.password) {
    throw AppError.badRequest('Base URL không được chứa thông tin đăng nhập.', 'INVALID_BASE_URL');
  }
  if (url.search || url.hash) {
    throw AppError.badRequest('Base URL không được chứa query string hoặc fragment.', 'INVALID_BASE_URL');
  }
  if (isBlockedHostname(url.hostname)) {
    throw AppError.badRequest('Base URL trỏ tới địa chỉ không được phép (localhost, link-local...).', 'BLOCKED_HOST');
  }
  const pathname = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${pathname}`;
}

/** Chuẩn hóa đường dẫn cấu hình (login path, prefix). Cho phép rỗng nếu `allowEmpty`. */
export function normalizeConfigPath(input, label, { allowEmpty = false } = {}) {
  const raw = String(input ?? '').trim();
  if (!raw) {
    if (allowEmpty) return '';
    throw AppError.badRequest(`${label} là bắt buộc.`, 'VALIDATION_ERROR');
  }
  const value = `/${raw.replace(/^\/+/, '').replace(/\/+$/, '')}`;
  if (
    value.length > 255 ||
    CONTROL_CHARS.test(value) ||
    /[\\?#\s]/.test(value) ||
    value.includes('//') ||
    value.split('/').some((s) => s === '.' || s === '..')
  ) {
    throw AppError.badRequest(`${label} không hợp lệ.`, 'VALIDATION_ERROR');
  }
  return value === '/' && allowEmpty ? '' : value;
}

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw AppError.badRequest('URL chứa ký tự mã hóa không hợp lệ.', 'INVALID_URL');
  }
}

export const READ_MODES = Object.freeze({ FILE: 'file', API: 'api' });
const MAX_QUERY_PARAMS = 50;

/** Kiểm tra từng đoạn đường dẫn (đã giải mã): không có "..", ".", "/" hoặc "\" ẩn trong %xx. */
function assertSafePath(pathPart) {
  const segments = pathPart.split('/').filter((s, i, arr) => s !== '' || i === arr.length - 1);
  const decoded = segments.map(decodeSegment);
  if (decoded.some((s) => s === '.' || s === '..' || s.includes('/') || s.includes('\\') || CONTROL_CHARS.test(s))) {
    throw AppError.badRequest('URL không được chứa "..", "." hoặc dấu "/" đã mã hóa.', 'INVALID_URL');
  }
}

function normalizeQueryParams(params) {
  if (params === undefined || params === null) return [];
  if (!Array.isArray(params) || params.length > MAX_QUERY_PARAMS) {
    throw AppError.badRequest(`Query params phải là danh sách tối đa ${MAX_QUERY_PARAMS} cặp key/value.`, 'INVALID_QUERY');
  }
  return params
    .filter((p) => p && typeof p.key === 'string' && p.key.trim() !== '')
    .map((p) => {
      const key = p.key.trim();
      const value = p.value === undefined || p.value === null ? '' : String(p.value);
      if (key.length > 200 || value.length > 2000 || CONTROL_CHARS.test(key) || CONTROL_CHARS.test(value)) {
        throw AppError.badRequest(`Query param "${key.slice(0, 50)}" không hợp lệ.`, 'INVALID_QUERY');
      }
      return { key, value };
    });
}

/**
 * Hàm ghép URL dùng chung cho chức năng Đọc dữ liệu.
 *
 * | Trường hợp            | Kết quả                                              |
 * |-----------------------|------------------------------------------------------|
 * | mode = file           | Base URL + filesPrefix + "/" + đường dẫn file        |
 * | mode = api            | Base URL + "/" + đường dẫn API (không thêm tiền tố)  |
 * | Dán URL đầy đủ        | Dùng nguyên URL, nhưng bắt buộc cùng origin với Base URL |
 *
 * - Không ghép trùng tiền tố file nếu người dùng đã dán đầy đủ.
 * - Giữ nguyên chữ hoa/thường, giữ nguyên các ký tự đã mã hóa hợp lệ và query string.
 * - Chặn scheme khác http/https, `//host`, `..`, ký tự điều khiển, dấu `\`, domain khác Site.
 */
export function buildReadUrl({ baseUrl, mode = READ_MODES.FILE, filesPrefix = '', input, queryParams }) {
  if (![READ_MODES.FILE, READ_MODES.API].includes(mode)) {
    throw AppError.badRequest('Phương thức đọc phải là "file" hoặc "api".', 'INVALID_MODE');
  }
  if (typeof input !== 'string') throw AppError.badRequest('Vui lòng nhập đường dẫn.', 'INVALID_URL');
  let raw = input.trim();
  if (!raw) throw AppError.badRequest('Vui lòng nhập đường dẫn.', 'INVALID_URL');
  if (raw.length > MAX_RELATIVE_URL_LENGTH) throw AppError.badRequest('URL quá dài.', 'INVALID_URL');
  if (CONTROL_CHARS.test(raw) || raw.includes('\\')) {
    throw AppError.badRequest('URL chứa ký tự không hợp lệ.', 'INVALID_URL');
  }
  const hashIndex = raw.indexOf('#');
  if (hashIndex >= 0) raw = raw.slice(0, hashIndex);

  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, '');
  let target;

  if (raw.startsWith('//')) {
    throw AppError.badRequest('Không hỗ trợ URL dạng "//domain". Hãy dán URL đầy đủ (http/https) hoặc đường dẫn tương đối.', 'ABSOLUTE_URL_NOT_ALLOWED');
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    // Người dùng dán URL đầy đủ → dùng nguyên URL (không ghép Base URL lần nữa).
    if (!/^https?:\/\//i.test(raw)) {
      throw AppError.badRequest('Chỉ hỗ trợ URL http:// hoặc https://.', 'UNSUPPORTED_SCHEME');
    }
    try {
      target = new URL(raw);
    } catch {
      throw AppError.badRequest('URL đầy đủ không hợp lệ.', 'INVALID_URL');
    }
    if (target.username || target.password) {
      throw AppError.badRequest('URL không được chứa thông tin đăng nhập.', 'INVALID_URL');
    }
    if (target.origin !== base.origin) {
      throw AppError.badRequest(
        `URL thuộc domain ${target.host}, khác domain của Site đang chọn (${base.host}). Chọn đúng Site hoặc nhập đường dẫn tương đối.`,
        'URL_DOMAIN_MISMATCH',
      );
    }
    const q = raw.indexOf('?');
    assertSafePath((q >= 0 ? raw.slice(0, q) : raw).replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+/, ''));
  } else {
    const qIndex = raw.indexOf('?');
    let pathPart = (qIndex >= 0 ? raw.slice(0, qIndex) : raw).replace(/^\/+/, '');
    const queryPart = qIndex >= 0 ? raw.slice(qIndex + 1) : '';
    assertSafePath(pathPart);

    if (mode === READ_MODES.FILE) {
      const prefix = (filesPrefix || '').replace(/^\/+|\/+$/g, '');
      const alreadyPrefixed = prefix && (pathPart === prefix || pathPart.startsWith(`${prefix}/`));
      if (prefix && !alreadyPrefixed) pathPart = `${prefix}/${pathPart}`;
      if (prefix && (pathPart === prefix || pathPart === `${prefix}/`)) {
        throw AppError.badRequest('Vui lòng nhập đường dẫn file báo cáo.', 'INVALID_URL');
      }
    }
    if (!pathPart) throw AppError.badRequest('Vui lòng nhập đường dẫn.', 'INVALID_URL');

    target = new URL(`${base.origin}${basePath}/${pathPart}${queryPart ? `?${queryPart}` : ''}`);
    if (target.origin !== base.origin || !target.pathname.startsWith(`${basePath}/`)) {
      throw AppError.badRequest('URL nằm ngoài phạm vi cho phép của site.', 'URL_OUT_OF_SCOPE');
    }
  }

  let href = target.href.replace(/#.*$/, '');
  for (const { key, value } of normalizeQueryParams(queryParams)) {
    href += `${href.includes('?') ? '&' : '?'}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
  }
  return href;
}

/** Tương thích chức năng cũ: đọc file báo cáo theo cấu hình site (Base URL + get_path_prefix). */
export function buildSiteRequestUrl(site, relativeInput) {
  return buildReadUrl({ baseUrl: site.base_url, mode: READ_MODES.FILE, filesPrefix: site.get_path_prefix, input: relativeInput });
}

/** Ghép URL cố định trong cấu hình site (vd. login path). */
export function buildSiteFixedUrl(site, path) {
  const base = new URL(site.base_url);
  const basePath = base.pathname.replace(/\/+$/, '');
  return new URL(`${base.origin}${basePath}${path}`).toString();
}

/**
 * Hàm `lookup` cho http(s).Agent: phân giải DNS rồi kiểm tra IP đích, chống DNS rebinding
 * trỏ domain hợp lệ về localhost / link-local.
 */
export function safeLookup(hostname, options, callback) {
  const opts = typeof options === 'function' ? {} : options || {};
  const cb = typeof options === 'function' ? options : callback;
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return cb(err);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: opts.family || 4 }];
    const allowed = list.filter((a) => isIpAllowed(a.address));
    if (!allowed.length) {
      const e = new Error(`Địa chỉ đích bị chặn: ${hostname}`);
      e.code = 'EBLOCKEDHOST';
      return cb(e);
    }
    if (opts.all) return cb(null, allowed);
    return cb(null, allowed[0].address, allowed[0].family);
  });
}
