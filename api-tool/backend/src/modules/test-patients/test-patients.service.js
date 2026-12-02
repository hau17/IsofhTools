import crypto from 'node:crypto';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { getSetting, getTestPatientSettings } from '../settings/settings.service.js';
import { isSiteUsable, sitesRepository } from '../sites/sites.repository.js';
import { assessTestPatientEligibility } from './environment.js';
import { runQueue } from './run.queue.js';
import { liveRuns } from './run.state.js';
import { executeRun } from './run.worker.js';
import { RUN_STATUSES, runsRepository, STEP_KEYS } from './runs.repository.js';
import { readTestPatientConfig } from './site-config.js';

export const DEFAULT_DEPOSIT_AMOUNT = 5000000;
const PATIENT_TYPES = ['BHYT', 'DV'];
const INTERRUPTED_JOB_MESSAGE = 'Tiến trình dừng khi đang xử lý NB này — kiểm tra trên SAKURA trước khi tạo lại.';

runQueue.setWorker(executeRun);

function isEligible(site) {
  return isSiteUsable(site) && assessTestPatientEligibility(site).eligible;
}

/** Site được phép tạo NB test: đang hoạt động, không khóa, đã cấp quyền, môi trường DEV/TEST/UAT đã xác minh. */
export function listEligibleSites() {
  return sitesRepository
    .listUsable()
    .filter(isEligible)
    .map((s) => ({ id: s.id, name: s.name, environment: s.environment, isDefault: !!s.is_default }));
}

export function getLimits() {
  const s = getTestPatientSettings();
  return {
    maxPatientsPerRun: s.maxPatientsPerRun,
    maxDelayMs: s.maxDelayMs,
    maxDepositAmount: s.maxDepositAmount,
    defaultDepositAmount: Math.min(DEFAULT_DEPOSIT_AMOUNT, s.maxDepositAmount),
    defaultDelayMs: 16000,
    historyRetentionDays: s.historyRetentionDays,
  };
}

function intField(body, field, label, min, max) {
  const v = body?.[field];
  if (!Number.isSafeInteger(v) || v < min || v > max) {
    throw AppError.badRequest(`${label} phải là số nguyên từ ${min.toLocaleString('vi-VN')} đến ${max.toLocaleString('vi-VN')}.`, 'VALIDATION_ERROR', {
      field,
    });
  }
  return v;
}

/** Ghép tiến độ trong bộ nhớ (lượt đang chạy) vào bản ghi tổng hợp. */
function decorate(run, sessionId) {
  const live = liveRuns.get(run.id);
  const successCount = live ? live.successCount : run.successCount;
  const failCount = live ? live.failCount : run.failCount;
  const processed = successCount + failCount;
  return {
    ...run,
    successCount,
    failCount,
    processed,
    notRunCount: ['queued', 'running'].includes(run.status) ? 0 : Math.max(0, run.total - processed),
    cancelRequested: !!live?.cancelRequested,
    queuePosition: run.status === 'queued' ? runQueue.position(run.id) : null,
    isMine: !!sessionId && run.ownerSessionId === sessionId,
    ownerSessionId: undefined,
  };
}

/**
 * Trạng thái từng bước suy ra từ kết quả cuối (không lưu JSON từng bước):
 * thành công → mọi bước thành công; thất bại → các bước trước bước lỗi thành công, sau đó "chưa chạy".
 * NB đang xử lý lấy tiến độ thực tế từ bộ nhớ.
 */
function deriveSteps(runSteps, job, liveCurrent) {
  const steps = {};
  let reachedFailure = false;
  for (const key of STEP_KEYS) {
    if (!runSteps.includes(key)) steps[key] = { status: 'disabled' };
    else if (job.status === 'success') steps[key] = { status: 'success' };
    else if (job.status === 'running') steps[key] = { status: liveCurrent?.steps[key] ?? (liveCurrent ? 'pending' : 'running') };
    else if (reachedFailure) steps[key] = { status: 'not_run' };
    else if (key === job.failedStep) {
      reachedFailure = true;
      steps[key] = { status: 'failed', code: job.errorCode, uncertain: /UNCERTAIN|INTERRUPTED/.test(job.errorCode || '') };
    } else steps[key] = { status: job.failedStep ? 'success' : 'not_run' };
  }
  return steps;
}

/** Tạo lượt chạy mới (1 bản ghi tổng hợp, chưa tạo bản ghi NB nào) và đưa vào hàng đợi. */
export function createRun(body, { sessionId }) {
  const settings = getTestPatientSettings();
  const siteId = intField(body, 'siteId', 'Site', 1, Number.MAX_SAFE_INTEGER);
  const patientType = body?.patientType;
  if (!PATIENT_TYPES.includes(patientType)) {
    throw AppError.badRequest('Loại người bệnh phải là BHYT hoặc DV (không BHYT).', 'VALIDATION_ERROR', { field: 'patientType' });
  }
  const count = intField(body, 'count', 'Số lượng người bệnh', 1, settings.maxPatientsPerRun);
  const depositAmount = intField(body, 'depositAmount', 'Số tiền tạm ứng', 1000, settings.maxDepositAmount);
  const delayMs = intField(body, 'delayMs', 'Delay giữa các request', 0, settings.maxDelayMs);

  const site = sitesRepository.findById(siteId);
  if (!site) throw AppError.notFound('Site không tồn tại.', 'SITE_NOT_FOUND');
  if (!isSiteUsable(site)) {
    throw AppError.forbidden(`Site "${site.name}" đang bị khóa hoặc ngừng hoạt động.`, 'SITE_NOT_USABLE');
  }
  const assessment = assessTestPatientEligibility(site);
  if (!assessment.eligible) {
    throw AppError.forbidden(`Site "${site.name}" không được phép tạo người bệnh test. ${assessment.reasons.join(' ')}`, 'TEST_PATIENT_FORBIDDEN');
  }
  if (runsRepository.countByStatus('queued') >= settings.maxQueuedRuns) {
    throw AppError.tooMany(`Hàng đợi đã đủ ${settings.maxQueuedRuns} lượt chờ. Vui lòng thử lại sau.`, 'QUEUE_FULL');
  }

  const cfg = readTestPatientConfig(site.test_patient_config);
  const runId = crypto.randomUUID();
  runsRepository.createRun({
    id: runId,
    siteId: site.id,
    siteName: site.name,
    patientType,
    total: count,
    depositAmount,
    delayMs,
    steps: cfg.enableKiosk ? ['kiosk', 'reception', 'order', 'deposit'] : ['reception', 'order', 'deposit'],
    ownerSessionId: sessionId,
  });
  logger.info('Tạo lượt NB test', { runId, siteId: site.id, count, patientType });
  runQueue.enqueue(runId);
  return getRunDetail(runId, { sessionId });
}

function isoDate(value, label) {
  if (value === undefined || value === null || value === '') return undefined;
  const t = Date.parse(value);
  if (!Number.isFinite(t)) throw AppError.badRequest(`${label} không hợp lệ.`, 'VALIDATION_ERROR');
  return new Date(t).toISOString();
}

/** Danh sách lịch sử: phân trang, lọc theo site / trạng thái / khoảng thời gian / của tôi; không tải chi tiết NB. */
export function listRuns(query, { sessionId }) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.pageSize, 10) || 20));
  const siteId = query.siteId ? Number.parseInt(query.siteId, 10) || undefined : undefined;
  const status = query.status || undefined;
  if (status && !RUN_STATUSES.includes(status)) throw AppError.badRequest('Trạng thái lọc không hợp lệ.', 'VALIDATION_ERROR');
  const { items, total } = runsRepository.listRuns({
    page,
    pageSize,
    siteId,
    status,
    from: isoDate(query.from, 'Từ ngày'),
    to: isoDate(query.to, 'Đến ngày'),
    ownerSessionId: query.mine === '1' ? (sessionId ?? -1) : undefined,
  });
  return { items: items.map((r) => decorate(r, sessionId)), meta: { page, pageSize, total } };
}

export function listHistorySites() {
  return runsRepository.listHistorySites();
}

/** Chi tiết một lượt: chỉ truy vấn khi người dùng mở lượt đó. */
export function getRunDetail(runId, { sessionId }) {
  const run = runsRepository.getRun(runId);
  if (!run) throw AppError.notFound('Không tìm thấy lượt chạy.', 'RUN_NOT_FOUND');
  const live = liveRuns.get(runId);
  const jobs = runsRepository.getJobs(runId).map((j) => ({
    ...j,
    steps: deriveSteps(run.steps, j, live?.current?.seq === j.seq ? live.current : null),
  }));
  return { ...decorate(run, sessionId), jobs };
}

/** Hủy lượt: lượt đang chờ hủy ngay; lượt đang chạy dừng sau khi xong người bệnh hiện tại. */
export function cancelRun(runId, { sessionId, isAdmin }) {
  const run = runsRepository.getRun(runId);
  if (!run) throw AppError.notFound('Không tìm thấy lượt chạy.', 'RUN_NOT_FOUND');
  if (!isAdmin && run.ownerSessionId !== sessionId) {
    throw AppError.forbidden('Chỉ người tạo lượt chạy hoặc Admin mới được hủy.', 'NOT_RUN_OWNER');
  }
  if (run.status === 'queued' && runQueue.remove(runId)) {
    runsRepository.finishRun(runId, { status: 'cancelled', successCount: 0, failCount: 0, message: 'Lượt chạy đã bị hủy trước khi bắt đầu.' });
  } else if (run.status === 'running' && liveRuns.requestCancel(runId)) {
    // Cờ hủy chỉ cần trong bộ nhớ: worker kiểm tra trước mỗi người bệnh.
  } else {
    throw AppError.conflict('Lượt chạy đã kết thúc, không thể hủy.', 'RUN_FINISHED');
  }
  return getRunDetail(runId, { sessionId });
}

/** Đánh dấu một lượt "running" không còn tiến trình xử lý là "bị gián đoạn"; bộ đếm tính lại từ bảng chi tiết. */
function markInterrupted(runId, message) {
  runsRepository.failRunningJobs(runId, INTERRUPTED_JOB_MESSAGE);
  const counts = runsRepository.countJobs(runId);
  runsRepository.finishRun(runId, { status: 'interrupted', ...counts, message });
}

/**
 * Khôi phục khi khởi động: lượt đang chạy dở → "bị gián đoạn" (không tự chạy lại để tránh tạo trùng NB / thu tiền trùng);
 * lượt đang chờ → đưa lại vào hàng đợi.
 */
export function recoverRuns() {
  for (const id of runsRepository.listIdsByStatus('running')) {
    markInterrupted(id, 'Backend khởi động lại khi lượt đang chạy. Các NB chưa xử lý không được thực hiện.');
  }
  const queued = runsRepository.listIdsByStatus('queued');
  for (const id of queued) runQueue.enqueue(id);
  if (queued.length) logger.info('Khôi phục lượt NB test đang chờ', { count: queued.length });
}

/**
 * Đối soát định kỳ: lượt "running" trong DB nhưng không còn được xử lý trong tiến trình (vd. ghi kết quả cuối thất bại)
 * → "bị gián đoạn". Đảm bảo không có lượt nào ở trạng thái Running vô thời hạn.
 */
export function reconcileStaleRuns() {
  let fixed = 0;
  for (const id of runsRepository.listIdsByStatus('running')) {
    if (runQueue.isActive(id) || liveRuns.get(id)) continue;
    markInterrupted(id, 'Lượt không còn được xử lý (mất kết nối tiến trình hoặc lỗi ghi lịch sử).');
    fixed++;
  }
  if (fixed) logger.warn('Đã đối soát lượt NB test bị treo', { count: fixed });
  return fixed;
}

const CLEANUP_BATCH = 200;
let cleanupRunning = false;

/**
 * Xóa lịch sử quá hạn theo batch (mặc định giữ 3 ngày; cấu hình 3/7/30/60/90).
 * Chỉ xóa lượt đã kết thúc; bản ghi NB liên quan xóa theo ON DELETE CASCADE.
 * Chỉ xóa lịch sử trong ứng dụng — KHÔNG gọi bất kỳ API nào của SAKURA.
 */
export async function cleanupHistory(now = Date.now()) {
  if (cleanupRunning) return 0;
  cleanupRunning = true;
  try {
    const days = getSetting('testPatients.historyRetentionDays');
    const cutoff = new Date(now - days * 86400000).toISOString();
    let deleted = 0;
    for (;;) {
      const n = runsRepository.deleteExpiredBatch(cutoff, CLEANUP_BATCH);
      deleted += n;
      if (n < CLEANUP_BATCH) break;
      await new Promise((r) => setImmediate(r)); // nhường event loop giữa các batch
    }
    if (deleted) logger.info('Đã dọn lịch sử tạo NB test quá hạn', { deleted, retentionDays: days });
    return deleted;
  } finally {
    cleanupRunning = false;
  }
}
