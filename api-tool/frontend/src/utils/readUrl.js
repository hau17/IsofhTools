export const DEFAULT_FILES_PREFIX = '/api/his/v1/files';

/**
 * Xem trước URL sẽ gọi (cùng quy tắc với backend `buildReadUrl`; backend vẫn kiểm tra lại).
 * Trả về { url } hoặc { error }.
 */
export function previewReadUrl({ baseUrl, mode, filesPrefix = DEFAULT_FILES_PREFIX, input, queryParams = [] }) {
  const raw = (input || '').trim().replace(/#.*$/, '');
  if (!baseUrl) return { error: 'Chưa có tên miền (Base URL).' };
  let base;
  try {
    base = new URL(baseUrl.trim());
    if (!['http:', 'https:'].includes(base.protocol)) return { error: 'Base URL phải bắt đầu bằng http:// hoặc https://' };
  } catch {
    return { error: 'Base URL không hợp lệ.' };
  }
  if (!raw) return { url: null };
  const basePath = base.pathname.replace(/\/+$/, '');
  let url;

  if (raw.startsWith('//')) return { error: 'Không hỗ trợ dạng "//domain".' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    if (!/^https?:\/\//i.test(raw)) return { error: 'Chỉ hỗ trợ http:// hoặc https://' };
    try {
      const u = new URL(raw);
      if (u.origin !== base.origin) return { error: `URL thuộc domain ${u.host}, khác Site đang chọn (${base.host}).` };
      url = u.href;
    } catch {
      return { error: 'URL không hợp lệ.' };
    }
  } else {
    const q = raw.indexOf('?');
    let path = (q >= 0 ? raw.slice(0, q) : raw).replace(/^\/+/, '');
    const query = q >= 0 ? raw.slice(q + 1) : '';
    if (mode === 'file') {
      const prefix = (filesPrefix || '').replace(/^\/+|\/+$/g, '');
      if (prefix && !(path === prefix || path.startsWith(`${prefix}/`))) path = `${prefix}/${path}`;
    }
    try {
      url = new URL(`${base.origin}${basePath}/${path}${query ? `?${query}` : ''}`).href;
    } catch {
      return { error: 'Đường dẫn không hợp lệ.' };
    }
  }
  for (const { key, value } of queryParams) {
    if (!key?.trim()) continue;
    url += `${url.includes('?') ? '&' : '?'}${encodeURIComponent(key.trim())}=${encodeURIComponent(value ?? '')}`;
  }
  return { url };
}
