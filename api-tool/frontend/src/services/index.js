import { api } from './apiClient.js';

export const authService = {
  me: () => api.get('/api/auth/me'),
  login: (username, password) => api.post('/api/auth/login', { username, password }),
  logout: () => api.post('/api/auth/logout'),
};

export const adminsService = {
  list: () => api.get('/api/admins').then((r) => r.data),
  create: (data) => api.post('/api/admins', data).then((r) => r.data),
  update: (id, data) => api.put(`/api/admins/${id}`, data).then((r) => r.data),
  lock: (id) => api.patch(`/api/admins/${id}/lock`).then((r) => r.data),
  unlock: (id) => api.patch(`/api/admins/${id}/unlock`).then((r) => r.data),
  resetPassword: (id, password) => api.patch(`/api/admins/${id}/password`, { password }).then((r) => r.data),
  remove: (id) => api.delete(`/api/admins/${id}`),
};

export const sitesService = {
  list: () => api.get('/api/sites').then((r) => r.data),
  create: (data) => api.post('/api/sites', data).then((r) => r.data),
  update: (id, data) => api.put(`/api/sites/${id}`, data).then((r) => r.data),
  lock: (id) => api.patch(`/api/sites/${id}/lock`).then((r) => r.data),
  unlock: (id) => api.patch(`/api/sites/${id}/unlock`).then((r) => r.data),
  activate: (id) => api.patch(`/api/sites/${id}/activate`).then((r) => r.data),
  deactivate: (id) => api.patch(`/api/sites/${id}/deactivate`).then((r) => r.data),
  setDefault: (id) => api.patch(`/api/sites/${id}/default`).then((r) => r.data),
  remove: (id) => api.delete(`/api/sites/${id}`),
  testConnection: (id) => api.post(`/api/sites/${id}/test-connection`).then((r) => r.data),
  getTestPatientConfig: (id) => api.get(`/api/sites/${id}/test-patient-config`).then((r) => r.data),
  updateTestPatientConfig: (id, data) => api.put(`/api/sites/${id}/test-patient-config`, data).then((r) => r.data),
  testLogin: (id) => api.post(`/api/sites/${id}/test-login`).then((r) => r.data),
};

export const toolsService = {
  /** Trả về { data: Site[], meta: { customSiteEnabled } }. */
  sites: () => api.get('/api/tools/sites'),
  /** target: { siteId } hoặc { customSite: { baseUrl, token } }. Token chỉ gửi trong body, không đưa vào URL. */
  read: ({ target, mode, url, queryParams }, signal) =>
    api.post('/api/tools/get-api', { ...target, mode, url, queryParams }, { signal }).then((r) => r.data),
  testConnection: (target) => api.post('/api/tools/test-connection', target).then((r) => r.data),
};

export const testPatientsService = {
  sites: () => api.get('/api/test-patients/sites').then((r) => r.data),
  limits: () => api.get('/api/test-patients/limits').then((r) => r.data),
  /** params: { page, pageSize, siteId, status, from, to, mine } → { data: Run[], meta: { page, pageSize, total } } */
  listRuns: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') qs.set(k, v);
    return api.get(`/api/test-patients/runs?${qs}`);
  },
  historySites: () => api.get('/api/test-patients/history-sites').then((r) => r.data),
  getRun: (runId) => api.get(`/api/test-patients/runs/${runId}`).then((r) => r.data),
  createRun: (data) => api.post('/api/test-patients/runs', data).then((r) => r.data),
  cancelRun: (runId) => api.post(`/api/test-patients/runs/${runId}/cancel`).then((r) => r.data),
};

export const settingsService = {
  getTestPatients: () => api.get('/api/settings/test-patients').then((r) => r.data),
  updateTestPatients: (data) => api.put('/api/settings/test-patients', data).then((r) => r.data),
};

export const systemService = {
  vpnStatus: (siteId, force = false) => {
    const qs = new URLSearchParams();
    if (siteId) qs.set('siteId', siteId);
    if (force) qs.set('force', '1');
    return api.get(`/api/system/vpn-status?${qs}`).then((r) => r.data);
  },
};
