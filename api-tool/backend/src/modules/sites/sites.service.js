import { config } from '../../config/index.js';
import { getDb } from '../../database/index.js';
import { encryptSecret } from '../../services/crypto.service.js';
import { describeNetworkError, siteHttpClient } from '../../services/httpClient.js';
import { AppError } from '../../utils/AppError.js';
import { normalizeBaseUrl, normalizeConfigPath } from '../../utils/urlSafety.js';
import { optionalBoolean, optionalString, requiredString } from '../../utils/validators.js';
import { loginToSite } from '../site-auth/site-auth.service.js';
import { tokenStore } from '../site-auth/token.store.js';
import { ENVIRONMENTS } from '../test-patients/environment.js';
import { isSiteUsable, sitesRepository, toAdminSite, toToolSite } from './sites.repository.js';

function getOrThrow(id) {
  const site = sitesRepository.findById(id);
  if (!site) throw AppError.notFound('Không tìm thấy site.');
  return site;
}

function assertNameAvailable(name, exceptId = null) {
  const existing = sitesRepository.findByName(name);
  if (existing && existing.id !== exceptId) throw AppError.conflict('Tên site đã tồn tại.', 'SITE_NAME_TAKEN');
}

/** Đọc & kiểm tra dữ liệu form site. `isCreate` = mật khẩu bắt buộc. */
function parseSiteInput(body, { isCreate }) {
  const name = requiredString(body, 'name', 'Tên site', { max: 100 });
  const baseUrl = normalizeBaseUrl(requiredString(body, 'baseUrl', 'Domain / Base URL', { max: 500 }));
  const loginPath = normalizeConfigPath(body?.loginPath || config.getApi.defaultLoginPath, 'Đường dẫn đăng nhập API');
  const getPathPrefix = normalizeConfigPath(
    body?.getPathPrefix === undefined ? config.getApi.defaultGetPrefix : body.getPathPrefix,
    'Tiền tố đường dẫn GET',
    { allowEmpty: true },
  );
  const username = requiredString(body, 'username', 'Tên đăng nhập API', { max: 100 });
  const password = isCreate
    ? requiredString(body, 'password', 'Mật khẩu API', { max: 256 })
    : optionalString(body, 'password', 'Mật khẩu API', { max: 256 });
  const environment = body?.environment === undefined || body.environment === '' ? undefined : body.environment;
  if (environment !== undefined && !ENVIRONMENTS.includes(environment)) {
    throw AppError.badRequest('Môi trường phải là DEV, TEST, UAT, PROD hoặc UNKNOWN.', 'VALIDATION_ERROR', { field: 'environment' });
  }
  return {
    environment,
    name,
    baseUrl,
    loginPath,
    getPathPrefix,
    username,
    password,
    isActive: optionalBoolean(body, 'isActive'),
    isLocked: optionalBoolean(body, 'isLocked'),
    isDefault: optionalBoolean(body, 'isDefault'),
  };
}

export const sitesService = {
  listForAdmin() {
    return sitesRepository.list().map(toAdminSite);
  },

  listForTool() {
    return sitesRepository.listUsable().map(toToolSite);
  },

  getForAdmin(id) {
    return toAdminSite(getOrThrow(id));
  },

  create(body) {
    const input = parseSiteInput(body, { isCreate: true });
    const db = getDb();
    return db.transaction(() => {
      assertNameAvailable(input.name);
      const isFirst = sitesRepository.count() === 0;
      let site = sitesRepository.create({
        ...input,
        environment: input.environment ?? 'UNKNOWN',
        encryptedPassword: encryptSecret(input.password),
        isActive: input.isActive ?? true,
        isLocked: input.isLocked ?? false,
      });
      if (input.isDefault || (isFirst && isSiteUsable(site))) site = sitesRepository.setDefault(site.id);
      return toAdminSite(site);
    })();
  },

  update(id, body) {
    const input = parseSiteInput(body, { isCreate: false });
    const db = getDb();
    return db.transaction(() => {
      const current = getOrThrow(id);
      assertNameAvailable(input.name, id);
      const environment = input.environment ?? current.environment;
      let site = sitesRepository.update(id, {
        ...input,
        environment,
        // Không nhập mật khẩu mới → giữ nguyên mật khẩu cũ.
        encryptedPassword: input.password ? encryptSecret(input.password) : current.encrypted_password,
      });
      // Đổi Base URL hoặc môi trường → phải xác minh lại trước khi được tạo NB test.
      if (current.base_url !== site.base_url || current.environment !== environment) {
        site = sitesRepository.revokeTestPatientPermission(id);
      }
      if (input.isDefault === true && !site.is_default) site = sitesRepository.setDefault(id);
      tokenStore.clearSite(id);
      return toAdminSite(site);
    })();
  },

  setLocked(id, locked) {
    getOrThrow(id);
    const site = sitesRepository.setFlag(id, 'is_locked', locked);
    if (locked) tokenStore.clearSite(id);
    return toAdminSite(site);
  },

  setActive(id, active) {
    getOrThrow(id);
    const site = sitesRepository.setFlag(id, 'is_active', active);
    if (!active) tokenStore.clearSite(id);
    return toAdminSite(site);
  },

  setDefault(id) {
    const site = getOrThrow(id);
    if (!isSiteUsable(site)) {
      throw AppError.badRequest('Chỉ có thể đặt mặc định cho site đang hoạt động và không bị khóa.', 'SITE_NOT_USABLE');
    }
    return toAdminSite(sitesRepository.setDefault(id));
  },

  delete(id) {
    getOrThrow(id);
    sitesRepository.delete(id);
    tokenStore.clearSite(id);
  },

  /** Kiểm tra khả năng kết nối tới Base URL (bất kỳ phản hồi HTTP nào = kết nối được). */
  async testConnection(id) {
    const site = getOrThrow(id);
    const started = Date.now();
    try {
      const res = await siteHttpClient.get(site.base_url, {
        timeout: Math.min(config.getApi.timeoutMs, 10000),
        maxContentLength: 256 * 1024,
        headers: { 'Accept-Language': 'vi' },
      });
      return {
        ok: true,
        status: res.status,
        durationMs: Date.now() - started,
        message: `Kết nối thành công tới ${site.base_url} (HTTP ${res.status}).`,
      };
    } catch (err) {
      return { ok: false, status: null, durationMs: Date.now() - started, message: describeNetworkError(err) };
    }
  },

  /** Thử đăng nhập API bằng thông tin đã cấu hình. Không trả token. */
  async testLogin(id) {
    const site = getOrThrow(id);
    try {
      const { durationMs } = await loginToSite(site);
      return { ok: true, durationMs, message: `Đăng nhập API site "${site.name}" thành công, đã nhận access token.` };
    } catch (err) {
      if (err instanceof AppError) return { ok: false, code: err.code, message: err.message };
      throw err;
    }
  },
};
