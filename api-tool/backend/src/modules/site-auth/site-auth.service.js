import { config } from '../../config/index.js';
import { decryptSecret, md5Hex } from '../../services/crypto.service.js';
import { describeNetworkError, isTimeoutError, siteHttpClient } from '../../services/httpClient.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { buildSiteFixedUrl } from '../../utils/urlSafety.js';

const MAX_LOGIN_RESPONSE_BYTES = 1024 * 1024;

function parseJsonBuffer(buffer) {
  try {
    return JSON.parse(Buffer.from(buffer).toString('utf8'));
  } catch {
    return null;
  }
}

/** Lấy thông báo lỗi do API trả về (nếu có), cắt ngắn để hiển thị an toàn. */
function apiMessage(body) {
  const msg = body?.message || body?.msg || body?.error?.message || body?.error;
  return typeof msg === 'string' ? msg.slice(0, 300) : null;
}

/**
 * Đăng nhập vào API của site theo cơ chế trong Postman Collection "5. SAKURA":
 *   POST {base_url}{login_path}
 *   Body: { taiKhoan, matKhau: MD5(rawPassword) }
 *   Thành công khi HTTP 200, code === 0 và có data.access_token.
 * Trả về access token (chỉ dùng trong backend, không bao giờ gửi về frontend).
 */
export async function loginToSite(site) {
  let rawPassword;
  try {
    rawPassword = decryptSecret(site.encrypted_password);
  } catch {
    throw new AppError(
      500,
      'SITE_CREDENTIAL_ERROR',
      'Không giải mã được mật khẩu API của site. Kiểm tra APP_ENCRYPTION_KEY hoặc cập nhật lại mật khẩu site.',
    );
  }

  const url = buildSiteFixedUrl(site, site.login_path);
  const started = Date.now();
  let res;
  try {
    res = await siteHttpClient.post(
      url,
      { taiKhoan: site.username, matKhau: md5Hex(rawPassword) },
      {
        headers: { 'Content-Type': 'application/json', 'Accept-Language': 'vi', Accept: 'application/json' },
        timeout: config.getApi.loginTimeoutMs,
        maxContentLength: MAX_LOGIN_RESPONSE_BYTES,
        decompress: true,
      },
    );
  } catch (err) {
    logger.warn('Đăng nhập API site lỗi kết nối', { siteId: site.id, code: err.code });
    if (isTimeoutError(err)) {
      throw new AppError(504, 'SITE_LOGIN_TIMEOUT', `Hết thời gian chờ khi đăng nhập API của site "${site.name}".`);
    }
    throw new AppError(502, 'SITE_LOGIN_NETWORK_ERROR', `Đăng nhập API site "${site.name}" thất bại: ${describeNetworkError(err)}`);
  }

  const durationMs = Date.now() - started;
  const body = parseJsonBuffer(res.data);

  if (res.status !== 200) {
    logger.warn('Đăng nhập API site bị từ chối', { siteId: site.id, status: res.status });
    const detail = apiMessage(body);
    throw new AppError(
      502,
      'SITE_LOGIN_FAILED',
      `Đăng nhập API site "${site.name}" thất bại (HTTP ${res.status})${detail ? `: ${detail}` : ''}.`,
      { upstreamStatus: res.status, durationMs },
    );
  }
  if (!body || body.code !== 0) {
    const detail = apiMessage(body);
    logger.warn('Đăng nhập API site trả về mã lỗi', { siteId: site.id, apiCode: body?.code });
    throw new AppError(
      502,
      'SITE_LOGIN_FAILED',
      `Đăng nhập API site "${site.name}" thất bại${detail ? `: ${detail}` : ' (sai tài khoản/mật khẩu API hoặc phản hồi không hợp lệ)'}.`,
      { upstreamStatus: res.status, apiCode: body?.code ?? null, durationMs },
    );
  }
  const token = body?.data?.access_token;
  if (typeof token !== 'string' || !token) {
    throw new AppError(502, 'SITE_LOGIN_NO_TOKEN', `API site "${site.name}" không trả về access_token.`, {
      upstreamStatus: res.status,
      durationMs,
    });
  }
  return { token, durationMs };
}
