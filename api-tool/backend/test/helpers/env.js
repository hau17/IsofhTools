// Phải được import TRƯỚC mọi module của ứng dụng (config đọc biến môi trường khi import).
import crypto from 'node:crypto';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DOTENV_PATH: '__no_env_file__',
  DB_FILE: ':memory:',
  APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'),
  ALLOW_LOOPBACK_SITES: 'true',
  VPN_CHECK_MODE: 'http',
  VPN_CHECK_URL: '',
  VPN_CHECK_TIMEOUT_MS: '1000',
  VPN_CHECK_CACHE_SECONDS: '0',
  GET_API_TIMEOUT_MS: '1500',
  SITE_LOGIN_TIMEOUT_MS: '1500',
  MAX_RESPONSE_BYTES: '200000',
  MAX_DECOMPRESSED_BYTES: '1000000',
  GET_API_RATE_LIMIT_PER_MINUTE: '1000',
  LOGIN_MAX_ATTEMPTS: '3',
  ADMIN_PASSWORD_MIN_LENGTH: '10',
  CUSTOM_SITE_ALLOWED_TARGETS: '10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.1/32',
});
