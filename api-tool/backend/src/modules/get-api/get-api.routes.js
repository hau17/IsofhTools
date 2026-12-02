import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../../config/index.js';
import { AppError } from '../../utils/AppError.js';
import { READ_MODES } from '../../utils/urlSafety.js';
import { parseId } from '../../utils/validators.js';
import { sitesService } from '../sites/sites.service.js';
import { executeGetApi, testReadTarget } from './get-api.service.js';

/** API công cụ Đọc dữ liệu — cho phép cả Guest và Admin (vẫn yêu cầu session + CSRF). */
export const toolsRouter = Router();

const getApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: config.getApi.rateLimitPerMinute,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `s:${req.session?.id ?? 'none'}`,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Bạn gửi quá nhiều request. Vui lòng đợi một chút.' } },
});

function requireSession(req) {
  if (!req.session) throw AppError.unauthorized('Phiên làm việc không hợp lệ. Vui lòng tải lại trang.', 'NO_SESSION');
}

/** Đọc đích từ body: { siteId } hoặc { customSite: { baseUrl, token } }. */
function parseTarget(body) {
  if (body?.customSite) {
    const { baseUrl, token } = body.customSite;
    if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
      throw AppError.badRequest('Vui lòng nhập tên miền (Base URL) của Site khác.', 'VALIDATION_ERROR', { field: 'baseUrl' });
    }
    return { customSite: { baseUrl, token } };
  }
  return { siteId: parseId(body?.siteId, 'Site') };
}

/** Danh sách site khả dụng (đang hoạt động, không bị khóa) cho dropdown. */
toolsRouter.get('/sites', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ data: sitesService.listForTool(), meta: { customSiteEnabled: config.customSites.enabled } });
});

toolsRouter.post('/get-api', getApiLimiter, async (req, res) => {
  requireSession(req);
  const mode = req.body?.mode ?? READ_MODES.FILE;
  const result = await executeGetApi({
    sessionId: req.session.id,
    ...parseTarget(req.body),
    mode,
    relativeUrl: req.body?.url,
    queryParams: req.body?.queryParams,
  });
  res.set('Cache-Control', 'no-store');
  res.json({ data: result });
});

toolsRouter.post('/test-connection', getApiLimiter, async (req, res) => {
  requireSession(req);
  res.json({ data: await testReadTarget(parseTarget(req.body)) });
});
