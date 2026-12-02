import { nowIso } from '../../database/index.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { isSiteUsable, sitesRepository } from '../sites/sites.repository.js';
import { getVpnStatus, VPN_STATUS } from '../vpn/vpn.service.js';
import { formatDateTime, generatePatient, insuranceCardDates } from './data-generator.js';
import { assessTestPatientEligibility } from './environment.js';
import { buildDepositBody, buildKioskBody, buildOrderBody, buildReceptionBhytBody, buildReceptionDvBody } from './payloads.js';
import { liveRuns } from './run.state.js';
import { runsRepository } from './runs.repository.js';
import { apiErrorMessage, sanitizeErrorMessage, SakuraRunClient, StepError } from './sakura-client.js';
import { readTestPatientConfig } from './site-config.js';

const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/** Site còn đủ điều kiện không (đọc lại từ DB mỗi lần kiểm tra — 1 truy vấn theo khóa chính). */
function checkSite(siteId) {
  const site = siteId ? sitesRepository.findById(siteId) : null;
  if (!site) return { site: null, reason: 'Site không còn tồn tại.' };
  const assessment = assessTestPatientEligibility(site);
  if (!isSiteUsable(site) || !assessment.eligible) {
    return { site, reason: `Site không còn đủ điều kiện: ${assessment.reasons.join(' ')}` };
  }
  return { site, reason: null };
}

/**
 * SAKURA có thể trả HTTP 200 + code 0 cho cả request nhưng gắn lỗi riêng vào từng bản ghi
 * (vd. chỉ định khám: data[i].code = 7812, data[i].message = "... không được thực hiện ở phòng ...").
 */
function recordError(record) {
  if (record && typeof record === 'object' && typeof record.code === 'number' && record.code !== 0) {
    return { code: record.code, message: `${record.message || 'SAKURA báo lỗi'} (mã ${record.code})` };
  }
  return null;
}

/** Gọi một bước và kiểm tra kết quả (HTTP 200 + code === 0 + lỗi từng bản ghi + điều kiện riêng). */
async function callStep(client, path, body, { validate, label }) {
  const { status, json, text, serverDate } = await client.post(path, body);
  if (status !== 200) {
    const detail = apiErrorMessage(json, text);
    throw new StepError(`${label}: HTTP ${status}${detail ? ` — ${detail}` : ''}`, { code: `HTTP_${status}`, httpStatus: status });
  }
  if (!json || json.code !== 0) {
    throw new StepError(`${label}: ${apiErrorMessage(json, text) || `API trả về code ${json?.code ?? 'không xác định'}`}`, {
      code: json && json.code !== undefined ? `API_${json.code}` : 'INVALID_RESPONSE',
      httpStatus: status,
    });
  }
  const records = Array.isArray(json.data) ? json.data : [json.data];
  const recordProblem = records.map(recordError).find(Boolean);
  if (recordProblem) {
    throw new StepError(`${label}: ${recordProblem.message}`, { code: `API_${recordProblem.code}`, httpStatus: status });
  }
  const problem = validate?.(json.data);
  if (problem) throw new StepError(`${label}: ${problem}`, { code: 'INVALID_RESPONSE', httpStatus: status });
  return { data: json.data, status, serverDate };
}

/**
 * Lỗi ghi lịch sử KHÔNG được làm dừng/ sai lệch việc tạo NB: ghi lỗi ra log, xử lý tiếp bằng trạng thái trong bộ nhớ.
 * Lượt sẽ được đối soát lại khi kết thúc (hoặc bởi cơ chế khôi phục nếu tiến trình dừng).
 */
function safeWrite(state, runId, label, fn) {
  try {
    fn();
    return true;
  } catch (err) {
    state.writeErrors++;
    logger.error('Lỗi ghi lịch sử tạo NB test', { runId, label, error: err });
    return false;
  }
}

/**
 * Xử lý tuần tự các bước cho MỘT người bệnh. Dữ liệu NB được sinh ngay tại đây (không lưu trước).
 * Ghi DB tại 3 mốc: bắt đầu, tạo được NB trên SAKURA (có mã NB), kết thúc. Tiến độ từng bước chỉ ở bộ nhớ.
 */
async function processPatient({ run, seq, cfg, client, state }) {
  let patient;
  try {
    patient = generatePatient({ patientType: run.patientType, maBhPrefix: cfg.bhyt.maBhPrefix, takenIdentities: state.takenIdentities });
  } catch (err) {
    logger.error('Không sinh được dữ liệu NB test', { runId: run.id, seq, error: err });
    state.failCount++;
    safeWrite(state, run.id, 'job-generate-failed', () =>
      runsRepository.upsertJob(run.id, seq, {
        ten_nb: '(không sinh được dữ liệu)',
        status: 'failed',
        error_code: 'GENERATE_FAILED',
        error_message: sanitizeErrorMessage(err.message),
        created_at: nowIso(),
        finished_at: nowIso(),
      }),
    );
    return false;
  }

  state.current = { seq, tenNb: patient.tenNb, steps: {} };
  safeWrite(state, run.id, 'job-start', () =>
    runsRepository.upsertJob(run.id, seq, { ten_nb: patient.tenNb, ma_bh: patient.maBh, status: 'running', created_at: nowIso() }),
  );

  const ids = {};
  let serverClockSkewMs = 0;
  const steps = [];
  if (cfg.enableKiosk) {
    steps.push({ key: 'kiosk', run: () => callStep(client, cfg.paths.kiosk, buildKioskBody(patient, cfg), { label: 'Lấy số kiosk' }) });
  }
  steps.push(
    {
      key: 'reception',
      run: async () => {
        const body =
          run.patientType === 'BHYT' ? buildReceptionBhytBody(patient, cfg, insuranceCardDates()) : buildReceptionDvBody(patient, cfg);
        const r = await callStep(client, cfg.paths.reception, body, {
          label: 'Tiếp đón',
          validate: (d) => (!d || typeof d !== 'object' ? 'không có dữ liệu đợt điều trị' : d.id ? null : 'không trả về data.id'),
        });
        ids.nbDotDieuTriId = r.data.id;
        ids.maHoSo = r.data.maHoSo ?? null;
        ids.maNb = r.data.maNb ?? null;
        // Giờ máy chủ SAKURA có thể nhanh hơn máy chạy ứng dụng → thời gian chỉ định phải theo giờ máy chủ.
        const serverNow = r.serverDate ? Date.parse(r.serverDate) : NaN;
        if (Number.isFinite(serverNow)) serverClockSkewMs = Math.max(0, serverNow - Date.now());
        // Mốc quan trọng: NB đã tồn tại trên SAKURA → lưu mã ngay để tra cứu nếu tiến trình dừng giữa chừng.
        safeWrite(state, run.id, 'job-created', () =>
          runsRepository.upsertJob(run.id, seq, { ma_nb: ids.maNb, ma_ho_so: ids.maHoSo, nb_dot_dieu_tri_id: ids.nbDotDieuTriId }),
        );
        return r;
      },
    },
    {
      key: 'order',
      run: () => {
        const thoiGian = formatDateTime(new Date(Date.now() + serverClockSkewMs + (serverClockSkewMs ? 1000 : 0)));
        return callStep(client, cfg.paths.order, buildOrderBody(ids.nbDotDieuTriId, cfg, thoiGian), {
          label: 'Chỉ định dịch vụ',
          validate: (d) => {
            if (!Array.isArray(d) || d.length === 0) return 'data không phải mảng hoặc rỗng';
            return d[0]?.id ? null : 'SAKURA không tạo dịch vụ khám (data[0].id rỗng)';
          },
        });
      },
    },
    {
      key: 'deposit',
      run: async () => {
        const r = await callStep(client, cfg.paths.deposit, buildDepositBody(ids.nbDotDieuTriId, cfg, run.depositAmount), {
          label: 'Thu tạm ứng',
          validate: (d) =>
            !d || typeof d !== 'object' ? 'không có dữ liệu phiếu' : d.trangThai === 40 ? null : `trạng thái phiếu ${d.trangThai} (mong đợi 40 — đã thu)`,
        });
        ids.soPhieuTamUng = r.data.soPhieu ?? null;
        return r;
      },
    },
  );

  let failure = null;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    state.current.steps[step.key] = 'running';
    try {
      await step.run();
      state.current.steps[step.key] = 'success';
    } catch (err) {
      const known = err instanceof StepError || err instanceof AppError;
      if (!known) logger.error('Lỗi khi tạo NB test', { runId: run.id, step: step.key, error: err });
      failure = {
        step: step.key,
        code: known ? err.code : 'UNEXPECTED_ERROR',
        message: sanitizeErrorMessage(known ? err.message : 'Lỗi không xác định khi gọi SAKURA.'),
      };
      break;
    }
    if (i < steps.length - 1) await sleep(run.delayMs);
  }

  if (failure) state.failCount++;
  else state.successCount++;
  state.current = null;
  safeWrite(state, run.id, 'job-finish', () =>
    runsRepository.upsertJob(run.id, seq, {
      ten_nb: patient.tenNb,
      ma_bh: patient.maBh,
      ma_nb: ids.maNb ?? null,
      ma_ho_so: ids.maHoSo ?? null,
      nb_dot_dieu_tri_id: ids.nbDotDieuTriId ?? null,
      so_phieu_tam_ung: ids.soPhieuTamUng ?? null,
      status: failure ? 'failed' : 'success',
      failed_step: failure?.step ?? null,
      error_code: failure?.code ?? null,
      error_message: failure?.message ?? null,
      finished_at: nowIso(),
    }),
  );
  return !failure;
}

/** Ghi kết quả cuối của lượt; thử lại vài lần vì đây là bản ghi bắt buộc phải chính xác. */
async function finalize(run, state, status, message = null) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      runsRepository.finishRun(run.id, { status, successCount: state.successCount, failCount: state.failCount, message });
      logger.info('Kết thúc lượt tạo NB test', { runId: run.id, status, success: state.successCount, failed: state.failCount });
      return;
    } catch (err) {
      logger.error('Lỗi ghi kết quả lượt tạo NB test', { runId: run.id, attempt, error: err });
      await sleep(200 * attempt);
    }
  }
  // Không ghi được: lượt vẫn ở trạng thái "running" trong DB → cơ chế đối soát định kỳ sẽ chuyển sang "bị gián đoạn".
}

function statusFromCounts(state, total) {
  if (state.successCount === total) return 'completed';
  if (state.successCount > 0) return 'partial';
  return 'failed';
}

/** Thực thi một lượt: các NB xử lý tuần tự; lỗi của một NB không dừng cả lượt. */
export async function executeRun(runId) {
  const run = runsRepository.getRun(runId);
  if (!run || run.status !== 'queued') return;
  const state = liveRuns.start(runId);
  try {
    await runInner(run, state);
  } finally {
    liveRuns.end(runId);
  }
}

async function runInner(run, state) {
  if (!safeWrite(state, run.id, 'run-start', () => runsRepository.markRunStarted(run.id))) return;
  logger.info('Bắt đầu lượt tạo NB test', { runId: run.id, siteId: run.siteId, total: run.total, type: run.patientType });

  let { site, reason } = checkSite(run.siteId);
  if (reason) return finalize(run, state, 'failed', reason);
  const cfg = readTestPatientConfig(site.test_patient_config);

  const vpn = await getVpnStatus({ site });
  if (vpn.status === VPN_STATUS.DISCONNECTED) return finalize(run, state, 'failed', vpn.message);

  const client = new SakuraRunClient(site);
  try {
    await client.login();
  } catch (err) {
    return finalize(run, state, 'failed', sanitizeErrorMessage(err instanceof AppError ? err.message : 'Đăng nhập API SAKURA thất bại.'));
  }

  for (let seq = 1; seq <= run.total; seq++) {
    if (state.cancelRequested) {
      const skipped = run.total - seq + 1;
      return finalize(run, state, 'cancelled', `Lượt chạy đã bị hủy theo yêu cầu. ${skipped} NB chưa thực hiện.`);
    }
    // Kiểm tra lại quyền/môi trường trước mỗi người bệnh: Admin có thể khóa site giữa chừng.
    ({ site, reason } = checkSite(run.siteId));
    if (!reason && site.base_url !== client.pinnedBaseUrl) {
      reason = 'Base URL của site đã thay đổi trong khi chạy — dừng để tránh tạo dữ liệu sai site.';
    }
    if (reason) {
      return finalize(run, state, state.successCount > 0 ? 'partial' : 'failed', `${reason} ${run.total - seq + 1} NB chưa thực hiện.`);
    }
    client.site = site;

    await processPatient({ run, seq, cfg, client, state });
    if (seq < run.total) await sleep(run.delayMs);
  }

  const status = statusFromCounts(state, run.total);
  const note = state.writeErrors ? `Có ${state.writeErrors} lỗi khi ghi lịch sử chi tiết (xem log backend).` : null;
  return finalize(run, state, status, note);
}
