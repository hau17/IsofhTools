import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import axios from 'axios';
import ipaddr from 'ipaddr.js';
import { config } from '../config/index.js';
import { AppError } from '../utils/AppError.js';
import { isIpAllowed, normalizeBaseUrl } from '../utils/urlSafety.js';

/**
 * Kiểm soát đích cho "Site khác" (domain do người dùng tự nhập) — chống SSRF:
 *  - Chỉ cho phép IP thuộc dải CIDR, hoặc tên miền khớp danh sách CUSTOM_SITE_ALLOWED_TARGETS.
 *  - Loopback / link-local / metadata / 0.0.0.0 luôn bị chặn (isIpAllowed).
 *  - Kiểm tra lại IP sau khi phân giải DNS ở thời điểm kết nối (chống DNS rebinding).
 */
function parseAllowlist(entries) {
  const cidrs = [];
  const hosts = [];
  for (const raw of entries) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry.includes('/') || net.isIP(entry)) {
      try {
        cidrs.push(entry.includes('/') ? ipaddr.parseCIDR(entry) : ipaddr.parseCIDR(`${entry}/${net.isIPv6(entry) ? 128 : 32}`));
      } catch {
        throw new Error(`CUSTOM_SITE_ALLOWED_TARGETS chứa giá trị không hợp lệ: ${raw}`);
      }
    } else {
      hosts.push(entry);
    }
  }
  return { cidrs, hosts };
}

let cached = null;
function allowlist() {
  if (!cached) cached = parseAllowlist(config.customSites.allowedTargets);
  return cached;
}

function hostMatches(hostname) {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return allowlist().hosts.some((p) => (p.startsWith('*.') ? h.endsWith(p.slice(1)) && h !== p.slice(2) : h === p));
}

function ipInAllowedRanges(ip) {
  let addr;
  try {
    addr = ipaddr.parse(ip);
  } catch {
    return false;
  }
  if (addr.kind() === 'ipv6' && addr.isIPv4MappedAddress()) addr = addr.toIPv4Address();
  return allowlist().cidrs.some(([range, bits]) => addr.kind() === range.kind() && addr.match(range, bits));
}

/** IP đích có được phép không (đã qua chặn mặc định + nằm trong allowlist hoặc tên miền được phép). */
function addressAllowed(ip, hostAllowed) {
  return isIpAllowed(ip) && (hostAllowed || ipInAllowedRanges(ip));
}

const NOT_ALLOWED_MESSAGE =
  'Domain của Site khác không nằm trong danh sách được phép (CUSTOM_SITE_ALLOWED_TARGETS). Liên hệ Admin để bổ sung hoặc khai báo Site trong trang Admin.';

/** Chuẩn hóa và kiểm tra Base URL của "Site khác". Trả về Base URL đã chuẩn hóa. */
export async function assertCustomTargetAllowed(baseUrlInput) {
  if (!config.customSites.enabled) {
    throw AppError.forbidden('Chức năng "Site khác" đang bị tắt (CUSTOM_SITE_ENABLED=false).', 'CUSTOM_SITE_DISABLED');
  }
  const baseUrl = normalizeBaseUrl(baseUrlInput);
  const hostname = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
  const hostAllowed = hostMatches(hostname);

  if (net.isIP(hostname)) {
    if (!addressAllowed(hostname, false)) throw AppError.forbidden(NOT_ALLOWED_MESSAGE, 'CUSTOM_TARGET_NOT_ALLOWED');
    return baseUrl;
  }
  let addresses;
  try {
    addresses = await dns.promises.lookup(hostname, { all: true });
  } catch {
    throw new AppError(502, 'CUSTOM_TARGET_DNS_ERROR', `Không phân giải được tên miền ${hostname}. Kiểm tra VPN hoặc DNS nội bộ.`);
  }
  if (!addresses.length || !addresses.every((a) => addressAllowed(a.address, hostAllowed))) {
    throw AppError.forbidden(NOT_ALLOWED_MESSAGE, 'CUSTOM_TARGET_NOT_ALLOWED');
  }
  return baseUrl;
}

function restrictedLookup(hostname, options, callback) {
  const opts = typeof options === 'function' ? {} : options || {};
  const cb = typeof options === 'function' ? options : callback;
  const hostAllowed = hostMatches(hostname);
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return cb(err);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: opts.family || 4 }];
    const allowed = list.filter((a) => addressAllowed(a.address, hostAllowed));
    if (!allowed.length || allowed.length !== list.length) {
      const e = new Error(`Địa chỉ đích bị chặn: ${hostname}`);
      e.code = 'EBLOCKEDHOST';
      return cb(e);
    }
    if (opts.all) return cb(null, allowed);
    return cb(null, allowed[0].address, allowed[0].family);
  });
}

const agentOptions = { keepAlive: false, lookup: restrictedLookup };

/** HTTP client cho "Site khác": cùng chính sách với client của site (không redirect, không proxy, giới hạn dung lượng). */
export const customHttpClient = axios.create({
  httpAgent: new http.Agent(agentOptions),
  httpsAgent: new https.Agent(agentOptions),
  proxy: false,
  maxRedirects: 0,
  decompress: false,
  responseType: 'arraybuffer',
  maxContentLength: config.getApi.maxResponseBytes,
  maxBodyLength: 1024 * 1024,
  validateStatus: () => true,
  transitional: { clarifyTimeoutError: true },
});

/** Chuẩn hóa Bearer Token người dùng nhập (cho phép dán kèm tiền tố "Bearer "). */
export function normalizeBearerToken(input) {
  if (typeof input !== 'string') throw AppError.badRequest('Vui lòng nhập Bearer Token.', 'INVALID_TOKEN');
  const token = input.trim().replace(/^bearer\s+/i, '');
  if (!token) throw AppError.badRequest('Vui lòng nhập Bearer Token.', 'INVALID_TOKEN');
  if (token.length > 8192 || /[\s\u0000-\u001F\u007F]/.test(token)) {
    throw AppError.badRequest('Bearer Token không hợp lệ (chứa khoảng trắng hoặc ký tự điều khiển).', 'INVALID_TOKEN');
  }
  return token;
}
