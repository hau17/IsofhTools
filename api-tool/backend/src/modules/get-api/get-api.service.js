import { config } from '../../config/index.js';
import { assertCustomTargetAllowed, customHttpClient, normalizeBearerToken } from '../../services/customTarget.js';
import { describeNetworkError, isTimeoutError, isTooLargeError, siteHttpClient } from '../../services/httpClient.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { buildReadUrl, READ_MODES } from '../../utils/urlSafety.js';
import { loginToSite } from '../site-auth/site-auth.service.js';
import { tokenStore } from '../site-auth/token.store.js';
import { sitesRepository } from '../sites/sites.repository.js';
import { getVpnStatus, VPN_STATUS } from '../vpn/vpn.service.js';
import { processResponseBody } from './response.processor.js';

const STATUS_HINTS = {
  400: 'Yêu cầu không hợp lệ (400). Kiểm tra lại đường dẫn và tham số.',
  401: 'API từ chối xác thực (401) kể cả sau khi đăng nhập lại. Token không hợp lệ hoặc tài khoản API không đủ quyền.',
  403: 'Tài khoản API không có quyền truy cập tài nguyên này (403).',
  404: 'Không tìm thấy tài nguyên (404). Kiểm tra lại URL, ngày hoặc mã file.',
  405: 'API không cho phép phương thức GET với đường dẫn này (405).',
  413: 'Tài nguyên quá lớn (413).',
  429: 'API đang giới hạn tần suất truy cập (429). Vui lòng thử lại sau.',
  500: 'Máy chủ API gặp lỗi nội bộ (500).',
  502: 'Máy chủ API trung gian lỗi (502).',
  503: 'Máy chủ API tạm thời không khả dụng (503).',
  504: 'Máy chủ API trung gian hết thời gian chờ (504).',
};

const CUSTOM_401_HINT = 'API từ chối xác thực (401): Bearer Token không hợp lệ hoặc đã hết hạn. Lấy token mới và thử lại.';

function statusHint(status, isCustom) {
  if (status >= 200 && status < 300) return null;
  if (status >= 300 && status < 400) {
    return `API trả về chuyển hướng (${status}). Ứng dụng không tự động theo chuyển hướng vì lý do bảo mật.`;
  }
  if (status === 401 && isCustom) return CUSTOM_401_HINT;
  return STATUS_HINTS[status] || `API trả về mã lỗi HTTP ${status}.`;
}

/** Kiểm tra site tồn tại, đang hoạt động và không bị khóa. */
export function getUsableSiteOrThrow(siteId) {
  const site = sitesRepository.findById(siteId);
  if (!site) throw AppError.notFound('Site không tồn tại hoặc đã bị xóa.', 'SITE_NOT_FOUND');
  if (site.is_locked) {
    throw AppError.forbidden(`Site "${site.name}" đã bị khóa, không thể sử dụng. Vui lòng chọn site khác.`, 'SITE_LOCKED');
  }
  if (!site.is_active) {
    throw AppError.forbidden(`Site "${site.name}" đang ngừng hoạt động. Vui lòng chọn site khác.`, 'SITE_INACTIVE');
  }
  return site;
}

/**
 * Xác định đích đọc dữ liệu: Site đã khai báo (đăng nhập tự động) hoặc "Site khác"
 * (domain + Bearer Token người dùng nhập, chỉ dùng cho request này, không lưu).
 */
export async function resolveTarget({ siteId, customSite }) {
  if (customSite) {
    const baseUrl = await assertCustomTargetAllowed(customSite.baseUrl);
    return {
      kind: 'custom',
      baseUrl,
      filesPrefix: config.getApi.customFilesPrefix,
      label: { id: null, name: 'Site khác', custom: true, baseUrl },
      client: customHttpClient,
      vpnSite: { id: `custom:${new URL(baseUrl).host}`, base_url: baseUrl },
      token: normalizeBearerToken(customSite.token),
    };
  }
  const site = getUsableSiteOrThrow(siteId);
  return {
    kind: 'site',
    site,
    baseUrl: site.base_url,
    filesPrefix: site.get_path_prefix,
    label: { id: site.id, name: site.name },
    client: siteHttpClient,
    vpnSite: site,
  };
}

async function sendGet(client, url, token, mode) {
  const started = Date.now();
  try {
    const res = await client.get(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept-Language': 'vi',
        'Accept-Encoding': 'gzip, deflate, br',
        Accept:
          mode === READ_MODES.API
            ? 'application/json, text/plain, */*'
            : 'application/json, application/gzip, application/octet-stream, text/plain, */*',
      },
      timeout: config.getApi.timeoutMs,
    });
    return { res, durationMs: Date.now() - started };
  } catch (err) {
    const durationMs = Date.now() - started;
    if (isTooLargeError(err)) {
      throw new AppError(
        413,
        'RESPONSE_TOO_LARGE',
        `Phản hồi vượt quá giới hạn ${Math.round(config.getApi.maxResponseBytes / 1024 / 1024)} MB. File quá lớn để hiển thị.`,
        { fullUrl: url, durationMs },
      );
    }
    if (isTimeoutError(err)) {
      throw new AppError(
        504,
        'UPSTREAM_TIMEOUT',
        `API không phản hồi sau ${Math.round(config.getApi.timeoutMs / 1000)} giây (timeout).`,
        { fullUrl: url, durationMs },
      );
    }
    throw new AppError(502, 'UPSTREAM_NETWORK_ERROR', describeNetworkError(err), { fullUrl: url, durationMs });
  }
}

const MAX_REDIRECTS = 3;

/**
 * Gửi GET và tự xử lý chuyển hướng: chỉ theo redirect khi đích vẫn cùng origin với Base URL
 * (allowlist); redirect ra ngoài bị chặn và trả về cho người dùng.
 */
async function sendGetWithSafeRedirects(target, url, token, mode) {
  const allowedOrigin = new URL(target.baseUrl).origin;
  let current = url;
  let totalMs = 0;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const { res, durationMs } = await sendGet(target.client, current, token, mode);
    totalMs += durationMs;
    const location = res.headers?.location;
    if (res.status < 300 || res.status >= 400 || !location || i === MAX_REDIRECTS) {
      return { res, durationMs: totalMs, finalUrl: current };
    }
    let next;
    try {
      next = new URL(location, current);
    } catch {
      return { res, durationMs: totalMs, finalUrl: current };
    }
    if (next.origin !== allowedOrigin) {
      throw new AppError(
        502,
        'REDIRECT_BLOCKED',
        `API chuyển hướng sang domain ngoài danh sách cho phép (${next.host}). Request đã bị chặn.`,
        { fullUrl: url, durationMs: totalMs },
      );
    }
    current = next.toString();
  }
  throw new AppError(502, 'TOO_MANY_REDIRECTS', 'API chuyển hướng quá nhiều lần.');
}

/**
 * Luồng Đọc dữ liệu:
 * đích hợp lệ → URL an toàn (theo phương thức file/api) → VPN → token
 * (Site đã khai báo: đăng nhập tự động, 401 thì đăng nhập lại 1 lần; Site khác: token người dùng nhập)
 * → GET → xử lý gzip/JSON.
 */
export async function executeGetApi({ sessionId, siteId, customSite, mode = READ_MODES.FILE, relativeUrl, queryParams }) {
  const totalStarted = Date.now();
  const target = await resolveTarget({ siteId, customSite });
  const fullUrl = buildReadUrl({ baseUrl: target.baseUrl, mode, filesPrefix: target.filesPrefix, input: relativeUrl, queryParams });

  const vpn = await getVpnStatus({ site: target.vpnSite });
  if (vpn.status === VPN_STATUS.DISCONNECTED) {
    throw new AppError(503, 'VPN_DISCONNECTED', vpn.message, { fullUrl, vpn });
  }

  let token = target.token;
  let loginDurationMs = null;
  if (target.kind === 'site') {
    const login = await loginToSite(target.site);
    tokenStore.set(sessionId, target.site.id, login.token);
    token = login.token;
    loginDurationMs = login.durationMs;
  }

  let { res, durationMs, finalUrl } = await sendGetWithSafeRedirects(target, fullUrl, token, mode);
  let retried = false;
  if (res.status === 401 && target.kind === 'site') {
    retried = true;
    tokenStore.delete(sessionId, target.site.id);
    const relogin = await loginToSite(target.site);
    tokenStore.set(sessionId, target.site.id, relogin.token);
    ({ res, durationMs, finalUrl } = await sendGetWithSafeRedirects(target, fullUrl, relogin.token, mode));
  }

  const rawSize = Buffer.byteLength(res.data || Buffer.alloc(0));
  let processed;
  try {
    processed = await processResponseBody(res.data, res.headers);
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    processed = {
      kind: 'error',
      body: '',
      contentType: res.headers['content-type'] || '',
      contentEncoding: res.headers['content-encoding'] || '',
      steps: [],
      notes: [],
      decodedSize: null,
      processingError: { code: err.code, message: err.message },
    };
  }

  logger.info('Đọc dữ liệu', {
    target: target.kind === 'site' ? `site:${target.site.id}` : `custom:${new URL(target.baseUrl).host}`,
    mode,
    status: res.status,
    durationMs,
    rawSize,
    kind: processed.kind,
    retried,
  });

  return {
    request: {
      site: target.label,
      method: 'GET',
      mode,
      url: fullUrl,
      ...(finalUrl !== fullUrl ? { redirectedTo: finalUrl } : {}),
    },
    response: {
      status: res.status,
      statusText: res.statusText || '',
      ok: res.status >= 200 && res.status < 300,
      hint: statusHint(res.status, target.kind === 'custom'),
      durationMs,
      totalDurationMs: Date.now() - totalStarted,
      loginDurationMs,
      sizeBytes: rawSize,
      ...processed,
    },
    retriedAfter401: retried,
    vpn: { status: vpn.status, method: vpn.method },
  };
}

/**
 * Kiểm tra kết nối cho màn hình Đọc dữ liệu (không trả token):
 * - Site đã khai báo: truy cập Base URL + thử đăng nhập API.
 * - Site khác: truy cập Base URL (token không kiểm tra được theo cách chung).
 */
export async function testReadTarget({ siteId, customSite }) {
  const target = await resolveTarget({ siteId, customSite });
  const checks = [];
  const started = Date.now();
  try {
    const res = await target.client.get(target.baseUrl, { timeout: 10000, maxContentLength: 256 * 1024, headers: { 'Accept-Language': 'vi' } });
    checks.push({ name: 'Kết nối máy chủ', ok: true, message: `Truy cập được ${target.baseUrl} (HTTP ${res.status}, ${Date.now() - started} ms).` });
  } catch (err) {
    checks.push({ name: 'Kết nối máy chủ', ok: false, message: describeNetworkError(err) });
  }
  if (target.kind === 'site' && checks[0].ok) {
    try {
      const { durationMs } = await loginToSite(target.site);
      checks.push({ name: 'Đăng nhập API', ok: true, message: `Đăng nhập thành công, đã nhận Bearer Token (${durationMs} ms).` });
    } catch (err) {
      checks.push({ name: 'Đăng nhập API', ok: false, message: err instanceof AppError ? err.message : 'Đăng nhập thất bại.' });
    }
  }
  if (target.kind === 'custom') {
    checks.push({ name: 'Bearer Token', ok: null, message: 'Token sẽ được kiểm tra khi lấy dữ liệu (401 = token không hợp lệ/hết hạn).' });
  }
  return { site: target.label, ok: checks.every((c) => c.ok !== false), checks };
}
