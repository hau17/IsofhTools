import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Thư mục gốc `api-tool/` (chứa .env, data/, backend/, frontend/). */
export const PROJECT_ROOT = path.resolve(__dirname, '../../..');

dotenv.config({ path: process.env.DOTENV_PATH || path.join(PROJECT_ROOT, '.env'), quiet: true });

function str(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : String(v).trim();
}

function int(name, fallback, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`Biến môi trường ${name} không hợp lệ: "${raw}"`);
  }
  return n;
}

function bool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

function list(name, fallback = []) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolvePath(p) {
  if (p === ':memory:') return p;
  return path.isAbsolute(p) ? p : path.resolve(PROJECT_ROOT, p);
}

const nodeEnv = str('NODE_ENV', 'development');

export const config = Object.freeze({
  env: nodeEnv,
  isProduction: nodeEnv === 'production',
  isTest: nodeEnv === 'test',

  server: {
    host: str('HOST', '127.0.0.1'),
    port: int('PORT', 4000, { min: 1, max: 65535 }),
    trustProxy: bool('TRUST_PROXY', false),
    /** Dải IP client được phép truy cập ứng dụng (CIDR). Mặc định: loopback + mạng nội bộ. */
    allowedClientCidrs: list('ALLOWED_CLIENT_CIDRS', [
      '127.0.0.0/8',
      '::1/128',
      '10.0.0.0/8',
      '172.16.0.0/12',
      '192.168.0.0/16',
      'fc00::/7',
    ]),
    /** Origin được phép gọi các API thay đổi dữ liệu (chống CSRF). Rỗng = chỉ cùng host. */
    allowedOrigins: list('ALLOWED_ORIGINS', []),
    serveFrontend: bool('SERVE_FRONTEND', true),
    frontendDist: resolvePath(str('FRONTEND_DIST', 'frontend/dist')),
  },

  database: {
    file: resolvePath(str('DB_FILE', 'data/app.db')),
  },

  security: {
    /** Khóa AES-256-GCM (32 byte, dạng base64 hoặc hex) để mã hóa mật khẩu API của site. */
    encryptionKey: str('APP_ENCRYPTION_KEY', ''),
    cookieName: str('SESSION_COOKIE_NAME', 'apitool_sid'),
    cookieSecure: bool('COOKIE_SECURE', false),
    /** Session khách: thời gian sống tối đa (phút). */
    guestSessionTtlMinutes: int('GUEST_SESSION_TTL_MINUTES', 480, { min: 5 }),
    /** Session Admin: hết hạn nếu không hoạt động (phút). */
    adminIdleTimeoutMinutes: int('ADMIN_IDLE_TIMEOUT_MINUTES', 30, { min: 1 }),
    /** Session Admin: thời gian sống tuyệt đối (phút). */
    adminAbsoluteTimeoutMinutes: int('ADMIN_ABSOLUTE_TIMEOUT_MINUTES', 480, { min: 5 }),
    loginMaxAttempts: int('LOGIN_MAX_ATTEMPTS', 5, { min: 1 }),
    loginWindowMinutes: int('LOGIN_WINDOW_MINUTES', 15, { min: 1 }),
    loginLockMinutes: int('LOGIN_LOCK_MINUTES', 15, { min: 1 }),
    passwordMinLength: int('ADMIN_PASSWORD_MIN_LENGTH', 10, { min: 8 }),
    /** Cho phép site trỏ tới localhost/loopback (chỉ dùng cho môi trường test/dev). */
    allowLoopbackSites: bool('ALLOW_LOOPBACK_SITES', false),
  },

  getApi: {
    timeoutMs: int('GET_API_TIMEOUT_MS', 30000, { min: 1000 }),
    loginTimeoutMs: int('SITE_LOGIN_TIMEOUT_MS', 15000, { min: 1000 }),
    /** Dung lượng tối đa của phản hồi (byte, trước giải nén). */
    maxResponseBytes: int('MAX_RESPONSE_BYTES', 20 * 1024 * 1024, { min: 1024 }),
    /** Dung lượng tối đa sau khi giải nén (byte). */
    maxDecompressedBytes: int('MAX_DECOMPRESSED_BYTES', 100 * 1024 * 1024, { min: 1024 }),
    rateLimitPerMinute: int('GET_API_RATE_LIMIT_PER_MINUTE', 30, { min: 1 }),
    defaultLoginPath: str('DEFAULT_SITE_LOGIN_PATH', '/api/his/v1/auth/login'),
    defaultGetPrefix: str('DEFAULT_SITE_GET_PREFIX', '/api/his/v1/files'),
    /** Tiền tố file báo cáo dùng cho "Site khác" (Site đã khai báo dùng cấu hình riêng). */
    customFilesPrefix: str('CUSTOM_SITE_FILES_PREFIX', '/api/his/v1/files'),
  },

  customSites: {
    /** Cho phép chọn "Site khác" (tự nhập domain + Bearer Token) ở màn hình Đọc dữ liệu. */
    enabled: bool('CUSTOM_SITE_ENABLED', true),
    /**
     * Đích được phép cho "Site khác": dải IP (CIDR) và/hoặc tên miền (vd. his.benhvien.vn, *.benhvien.vn).
     * Mặc định chỉ mạng nội bộ. Loopback/link-local/metadata luôn bị chặn.
     */
    allowedTargets: list('CUSTOM_SITE_ALLOWED_TARGETS', ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']),
  },

  testPatients: {
    /** Chuỗi con trong Base URL được coi là PROD (bổ sung cho danh sách mặc định). */
    prodUrlPatterns: list('PROD_URL_PATTERNS', []),
    requestTimeoutMs: int('TEST_PATIENT_REQUEST_TIMEOUT_MS', 30000, { min: 1000 }),
    /** Số lần đăng nhập lại tối đa trong một lượt khi SAKURA trả 401. */
    maxReloginsPerRun: int('TEST_PATIENT_MAX_RELOGINS', 3, { min: 0, max: 20 }),
  },

  vpn: {
    /** http | tcp | process | http+process | disabled */
    mode: str('VPN_CHECK_MODE', 'http'),
    /** Endpoint nội bộ đáng tin cậy, chỉ truy cập được khi đã kết nối VPN. */
    checkUrl: str('VPN_CHECK_URL', ''),
    timeoutMs: int('VPN_CHECK_TIMEOUT_MS', 4000, { min: 500 }),
    cacheSeconds: int('VPN_CHECK_CACHE_SECONDS', 10, { min: 0 }),
    processNames: list('VPN_PROCESS_NAMES', ['openvpn.exe', 'openvpn-gui.exe', 'OpenVPNConnect.exe']),
  },

  log: {
    level: str('LOG_LEVEL', 'info'),
  },
});

export function assertRuntimeConfig() {
  const problems = [];
  if (!config.security.encryptionKey) {
    problems.push('Thiếu APP_ENCRYPTION_KEY (chạy "npm run gen:key" trong backend để tạo khóa).');
  }
  if (config.security.adminAbsoluteTimeoutMinutes < config.security.adminIdleTimeoutMinutes) {
    problems.push('ADMIN_ABSOLUTE_TIMEOUT_MINUTES phải >= ADMIN_IDLE_TIMEOUT_MINUTES.');
  }
  if (!['http', 'tcp', 'process', 'http+process', 'disabled'].includes(config.vpn.mode)) {
    problems.push(`VPN_CHECK_MODE không hợp lệ: ${config.vpn.mode}`);
  }
  if (problems.length) {
    throw new Error(`Cấu hình không hợp lệ:\n - ${problems.join('\n - ')}`);
  }
}
