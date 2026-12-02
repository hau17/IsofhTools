import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { AppError } from '../../utils/AppError.js';
import { getSetting } from '../settings/settings.service.js';
import {
  cancelRun,
  createRun,
  getLimits,
  getRunDetail,
  listEligibleSites,
  listHistorySites,
  listRuns,
} from './test-patients.service.js';

/** Tạo người bệnh test — dùng được ở chế độ Guest; Backend kiểm tra quyền site ở mỗi lượt. */
export const testPatientsRouter = Router();

const RUN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function runIdParam(req) {
  if (!RUN_ID_PATTERN.test(req.params.runId)) throw AppError.badRequest('Run ID không hợp lệ.', 'INVALID_RUN_ID');
  return req.params.runId;
}

function requireSession(req) {
  if (!req.session) throw AppError.unauthorized('Phiên làm việc không hợp lệ. Vui lòng tải lại trang.', 'NO_SESSION');
  return req.session;
}

const createRunLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: () => getSetting('testPatients.runsPerMinute'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `tp:${req.session?.id ?? 'none'}`,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Bạn tạo lượt chạy quá nhanh. Vui lòng đợi một chút.' } },
});

testPatientsRouter.get('/sites', (req, res) => {
  res.json({ data: listEligibleSites() });
});

testPatientsRouter.get('/limits', (req, res) => {
  res.json({ data: getLimits() });
});

testPatientsRouter.get('/history-sites', (req, res) => {
  res.json({ data: listHistorySites() });
});

/** GET /runs?page=1&pageSize=20&siteId=&status=&from=&to=&mine=1 */
testPatientsRouter.get('/runs', (req, res) => {
  const { items, meta } = listRuns(req.query, { sessionId: req.session?.id });
  res.json({ data: items, meta });
});

testPatientsRouter.post('/runs', createRunLimiter, (req, res) => {
  const session = requireSession(req);
  res.status(202).json({ data: createRun(req.body, { sessionId: session.id }) });
});

testPatientsRouter.get('/runs/:runId', (req, res) => {
  res.json({ data: getRunDetail(runIdParam(req), { sessionId: req.session?.id }) });
});

testPatientsRouter.post('/runs/:runId/cancel', (req, res) => {
  const session = requireSession(req);
  res.json({ data: cancelRun(runIdParam(req), { sessionId: session.id, isAdmin: !!session.admin }) });
});
