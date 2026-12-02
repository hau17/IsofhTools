/**
 * HTTP client cho API nội bộ. Session nằm trong HttpOnly cookie (trình duyệt tự gửi);
 * CSRF token chỉ giữ trong bộ nhớ (không lưu localStorage/sessionStorage).
 */
let csrfToken = null;
let unauthorizedHandler = null;

export function setCsrfToken(token) {
  csrfToken = token || null;
}

/** Đăng ký callback khi backend báo mất quyền Admin (session hết hạn, bị khóa...). */
export function onUnauthorized(handler) {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function refreshCsrf() {
  const res = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
  if (res.ok) {
    const data = await res.json();
    setCsrfToken(data.csrfToken);
    return data;
  }
  return null;
}

export async function apiRequest(path, { method = 'GET', body, signal, retryCsrf = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'Không kết nối được tới máy chủ ứng dụng. Kiểm tra backend đã chạy chưa.');
  }

  if (res.status === 204) return null;
  let payload = null;
  const text = await res.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const err = payload?.error || {};
    if (res.status === 403 && err.code === 'CSRF_INVALID' && retryCsrf) {
      await refreshCsrf();
      return apiRequest(path, { method, body, signal, retryCsrf: false });
    }
    if (res.status === 401 && ['ADMIN_REQUIRED', 'UNAUTHORIZED'].includes(err.code) && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError(res.status, err.code || 'HTTP_ERROR', err.message || `Lỗi HTTP ${res.status}`, err.details);
  }
  return payload;
}

export const api = {
  get: (path, opts) => apiRequest(path, { ...opts, method: 'GET' }),
  post: (path, body, opts) => apiRequest(path, { ...opts, method: 'POST', body: body ?? {} }),
  put: (path, body, opts) => apiRequest(path, { ...opts, method: 'PUT', body: body ?? {} }),
  patch: (path, body, opts) => apiRequest(path, { ...opts, method: 'PATCH', body: body ?? {} }),
  delete: (path, opts) => apiRequest(path, { ...opts, method: 'DELETE' }),
};
