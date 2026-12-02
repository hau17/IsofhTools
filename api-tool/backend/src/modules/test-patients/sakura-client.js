import { config } from '../../config/index.js';
import { describeNetworkError, isTimeoutError, siteHttpClient } from '../../services/httpClient.js';
import { AppError } from '../../utils/AppError.js';
import { buildSiteFixedUrl } from '../../utils/urlSafety.js';
import { loginToSite } from '../site-auth/site-auth.service.js';
import { assessTestPatientEligibility } from './environment.js';

const MAX_ERROR_TEXT = 500;

/**
 * Lỗi khi gọi một bước nghiệp vụ.
 * `code`: HTTP_<status> | API_<mã SAKURA> | INVALID_RESPONSE | TIMEOUT_UNCERTAIN | NETWORK_UNCERTAIN.
 * `uncertain` = không rõ SAKURA đã xử lý hay chưa (không được tự gửi lại).
 */
export class StepError extends Error {
  constructor(message, { code = 'API_ERROR', httpStatus = null, uncertain = false } = {}) {
    super(message);
    this.name = 'StepError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.uncertain = uncertain;
  }
}

const MAX_STORED_ERROR = 300;

/** Rút gọn thông báo lỗi và loại bỏ thông tin xác thực trước khi lưu vào lịch sử. */
export function sanitizeErrorMessage(message) {
  return String(message ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [ẩn]')
    .replace(/eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[token ẩn]')
    .replace(/("?(?:password|matKhau|access_token|token)"?\s*[:=]\s*)"?[^",\s}]+"?/gi, '$1[ẩn]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_STORED_ERROR);
}

function parseBody(data) {
  const text = Buffer.from(data || []).toString('utf8');
  try {
    return { json: JSON.parse(text), text };
  } catch {
    return { json: null, text };
  }
}

export function apiErrorMessage(json, text) {
  const msg = json?.message || json?.msg || json?.error?.message || (typeof json?.error === 'string' ? json.error : null);
  const out = typeof msg === 'string' && msg ? msg : text || '';
  return out.slice(0, MAX_ERROR_TEXT);
}

/**
 * Client SAKURA dành riêng cho MỘT lượt chạy: token chỉ nằm trong đối tượng này (bộ nhớ),
 * không dùng chung giữa các lượt, không ghi xuống database.
 */
export class SakuraRunClient {
  constructor(site) {
    this.site = site;
    this.pinnedBaseUrl = site.base_url;
    this.token = null;
    this.relogins = 0;
  }

  /**
   * Chốt chặn cuối ngay trước khi gửi request: site phải còn đủ điều kiện môi trường
   * (không PROD, không cụm từ cấm) và Base URL không đổi so với lúc bắt đầu lượt.
   */
  assertSafeTarget() {
    const site = this.site;
    if (!site || site.base_url !== this.pinnedBaseUrl) {
      throw new AppError(409, 'TEST_PATIENT_TARGET_CHANGED', 'Base URL của site đã thay đổi trong khi chạy — dừng để tránh tạo dữ liệu sai site.');
    }
    const check = assessTestPatientEligibility(site, { requirePermission: false });
    if (!check.eligible) {
      throw new AppError(403, 'TEST_PATIENT_FORBIDDEN', `Chặn gửi request tới site "${site.name}": ${check.reasons.join(' ')}`);
    }
  }

  /** Đăng nhập (an toàn để thử lại vì không tạo dữ liệu): thử tối đa 3 lần khi lỗi mạng. */
  async login() {
    this.assertSafeTarget();
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const { token } = await loginToSite(this.site);
        this.token = token;
        return;
      } catch (err) {
        lastError = err;
        const retriable = err instanceof AppError && ['SITE_LOGIN_TIMEOUT', 'SITE_LOGIN_NETWORK_ERROR'].includes(err.code);
        if (!retriable) break;
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    throw lastError;
  }

  /**
   * POST JSON tới SAKURA. Không tự thử lại khi timeout/lỗi mạng/5xx (có thể tạo dữ liệu trùng).
   * Chỉ đăng nhập lại và gửi lại khi SAKURA trả 401 — request đã bị từ chối nên chưa được xử lý.
   */
  async post(path, body) {
    if (!this.token) await this.login();
    const send = async () => {
      this.assertSafeTarget();
      try {
        return await siteHttpClient.post(buildSiteFixedUrl(this.site, path), body, {
          headers: {
            Authorization: `Bearer ${this.token}`,
            'Content-Type': 'application/json',
            'Accept-Language': 'vi',
            Accept: 'application/json',
          },
          timeout: config.testPatients.requestTimeoutMs,
          maxContentLength: 5 * 1024 * 1024,
          decompress: true,
        });
      } catch (err) {
        const timeout = isTimeoutError(err);
        const reason = timeout ? 'Hết thời gian chờ phản hồi' : describeNetworkError(err);
        throw new StepError(
          `${reason}. Thao tác có thể đã được thực hiện trên SAKURA — kiểm tra trước khi tạo lại.`,
          { code: timeout ? 'TIMEOUT_UNCERTAIN' : 'NETWORK_UNCERTAIN', uncertain: true },
        );
      }
    };

    let res = await send();
    if (res.status === 401 && this.relogins < config.testPatients.maxReloginsPerRun) {
      this.relogins++;
      this.token = null;
      await this.login();
      res = await send();
    }
    const { json, text } = parseBody(res.data);
    return { status: res.status, json, text, serverDate: res.headers?.date ?? null };
  }
}
