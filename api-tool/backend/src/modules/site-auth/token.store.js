/**
 * Kho token API của site, chỉ nằm trong bộ nhớ backend (không ghi xuống đĩa / database).
 * Khóa = (session ứng dụng, site) để token giữa các người dùng và giữa các site không bị lẫn.
 */
const store = new Map();

const keyOf = (sessionId, siteId) => `${sessionId}:${siteId}`;

export const tokenStore = {
  set(sessionId, siteId, token, ttlMs = 30 * 60 * 1000) {
    store.set(keyOf(sessionId, siteId), { token, siteId, sessionId, expiresAt: Date.now() + ttlMs });
  },

  get(sessionId, siteId) {
    const entry = store.get(keyOf(sessionId, siteId));
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      store.delete(keyOf(sessionId, siteId));
      return null;
    }
    return entry.token;
  },

  delete(sessionId, siteId) {
    store.delete(keyOf(sessionId, siteId));
  },

  clearSession(sessionId) {
    for (const [k, v] of store) if (v.sessionId === sessionId) store.delete(k);
  },

  clearSite(siteId) {
    for (const [k, v] of store) if (v.siteId === siteId) store.delete(k);
  },

  purgeExpired() {
    const now = Date.now();
    for (const [k, v] of store) if (v.expiresAt <= now) store.delete(k);
  },

  size() {
    return store.size;
  },

  clearAll() {
    store.clear();
  },
};
