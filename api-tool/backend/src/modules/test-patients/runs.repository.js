import { getDb, nowIso } from '../../database/index.js';

export const STEP_KEYS = ['kiosk', 'reception', 'order', 'deposit'];
export const TERMINAL_STATUSES = ['completed', 'partial', 'failed', 'cancelled', 'interrupted'];
export const RUN_STATUSES = ['queued', 'running', ...TERMINAL_STATUSES];

/** Cột cho danh sách lịch sử (không tải cấu hình/chi tiết). */
const SUMMARY_COLUMNS =
  'id, site_id, site_name, patient_type, total, success_count, fail_count, status, owner_session_id, created_at, started_at, finished_at';
const DETAIL_COLUMNS = `${SUMMARY_COLUMNS}, deposit_amount, delay_ms, steps, message`;
const JOB_COLUMNS =
  'seq, ten_nb, ma_bh, ma_nb, ma_ho_so, nb_dot_dieu_tri_id, so_phieu_tam_ung, status, failed_step, error_code, error_message, created_at, finished_at';

function toRun(row) {
  if (!row) return null;
  return {
    id: row.id,
    siteId: row.site_id,
    siteName: row.site_name,
    patientType: row.patient_type,
    total: row.total,
    successCount: row.success_count,
    failCount: row.fail_count,
    status: row.status,
    ownerSessionId: row.owner_session_id,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    ...(row.steps !== undefined
      ? { depositAmount: row.deposit_amount, delayMs: row.delay_ms, steps: row.steps.split(','), message: row.message }
      : {}),
  };
}

function toJob(row) {
  return {
    seq: row.seq,
    tenNb: row.ten_nb,
    maBh: row.ma_bh,
    maNb: row.ma_nb,
    maHoSo: row.ma_ho_so,
    nbDotDieuTriId: row.nb_dot_dieu_tri_id,
    soPhieuTamUng: row.so_phieu_tam_ung,
    status: row.status,
    failedStep: row.failed_step,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

function buildFilters({ siteId, status, from, to, ownerSessionId }) {
  const where = [];
  const params = {};
  if (siteId) {
    where.push('site_id = @siteId');
    params.siteId = siteId;
  }
  if (status) {
    where.push('status = @status');
    params.status = status;
  }
  if (from) {
    where.push('created_at >= @from');
    params.from = from;
  }
  if (to) {
    where.push('created_at < @to');
    params.to = to;
  }
  if (ownerSessionId) {
    where.push('owner_session_id = @ownerSessionId');
    params.ownerSessionId = ownerSessionId;
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

export const runsRepository = {
  createRun(run) {
    getDb()
      .prepare(
        `INSERT INTO test_patient_runs (id, site_id, site_name, patient_type, total, deposit_amount, delay_ms, steps,
                                        status, owner_session_id, created_at)
         VALUES (@id, @siteId, @siteName, @patientType, @total, @depositAmount, @delayMs, @steps, 'queued', @ownerSessionId, @now)`,
      )
      .run({ ...run, steps: run.steps.join(','), now: nowIso() });
  },

  getRun(id) {
    return toRun(getDb().prepare(`SELECT ${DETAIL_COLUMNS} FROM test_patient_runs WHERE id = ?`).get(id));
  },

  /** Danh sách có phân trang + lọc; 2 truy vấn (đếm + trang), mới nhất trước. */
  listRuns({ page = 1, pageSize = 20, ...filters }) {
    const db = getDb();
    const { sql, params } = buildFilters(filters);
    const total = db.prepare(`SELECT COUNT(*) FROM test_patient_runs ${sql}`).pluck().get(params);
    const items = db
      .prepare(`SELECT ${SUMMARY_COLUMNS} FROM test_patient_runs ${sql} ORDER BY created_at DESC LIMIT @limit OFFSET @offset`)
      .all({ ...params, limit: pageSize, offset: (page - 1) * pageSize })
      .map(toRun);
    return { items, total };
  },

  /** Các site từng có lượt chạy (cho bộ lọc lịch sử). */
  listHistorySites() {
    return getDb()
      .prepare('SELECT site_id AS id, site_name AS name FROM test_patient_runs GROUP BY site_id, site_name ORDER BY site_name')
      .all();
  },

  listIdsByStatus(status) {
    return getDb().prepare('SELECT id FROM test_patient_runs WHERE status = ? ORDER BY created_at').pluck().all(status);
  },

  countByStatus(status) {
    return getDb().prepare('SELECT COUNT(*) FROM test_patient_runs WHERE status = ?').pluck().get(status);
  },

  getJobs(runId) {
    return getDb().prepare(`SELECT ${JOB_COLUMNS} FROM test_patient_jobs WHERE run_id = ? ORDER BY seq`).all(runId).map(toJob);
  },

  markRunStarted(id) {
    getDb().prepare("UPDATE test_patient_runs SET status = 'running', started_at = ? WHERE id = ?").run(nowIso(), id);
  },

  /** Ghi kết quả cuối cùng của lượt (bộ đếm lấy từ bộ nhớ hoặc tính lại từ bảng chi tiết). */
  finishRun(id, { status, successCount, failCount, message = null }) {
    getDb()
      .prepare(
        `UPDATE test_patient_runs SET status = ?, success_count = ?, fail_count = ?, message = COALESCE(?, message), finished_at = ?
          WHERE id = ?`,
      )
      .run(status, successCount, failCount, message, nowIso(), id);
  },

  setRunMessage(id, message) {
    getDb().prepare('UPDATE test_patient_runs SET message = ? WHERE id = ?').run(message, id);
  },

  /** Đếm lại từ bảng chi tiết (dùng khi khôi phục lượt bị gián đoạn). */
  countJobs(runId) {
    const row = getDb()
      .prepare(
        `SELECT COALESCE(SUM(status = 'success'), 0) AS success, COALESCE(SUM(status = 'failed'), 0) AS failed
           FROM test_patient_jobs WHERE run_id = ?`,
      )
      .get(runId);
    return { successCount: row.success, failCount: row.failed };
  },

  /**
   * Ghi người bệnh theo khóa (run_id, seq) — idempotent: gọi lại không tạo bản ghi trùng.
   * `fields` chỉ chứa các cột cần cập nhật ở mốc hiện tại.
   */
  upsertJob(runId, seq, fields) {
    const db = getDb();
    const cols = Object.keys(fields);
    const updated = db
      .prepare(`UPDATE test_patient_jobs SET ${cols.map((c) => `${c} = @${c}`).join(', ')} WHERE run_id = @run_id AND seq = @seq`)
      .run({ run_id: runId, seq, ...fields }).changes;
    if (updated) return;
    // Chưa có bản ghi (vd. lần ghi "bắt đầu" bị lỗi trước đó) → tạo mới với giá trị bắt buộc mặc định.
    const row = { ten_nb: '(không rõ)', status: 'running', created_at: nowIso(), ...fields };
    const insertCols = ['run_id', 'seq', ...Object.keys(row)];
    db.prepare(
      `INSERT INTO test_patient_jobs (${insertCols.join(', ')}) VALUES (${insertCols.map((c) => `@${c}`).join(', ')})
       ON CONFLICT (run_id, seq) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`,
    ).run({ run_id: runId, seq, ...row });
  },

  /** Người bệnh đang xử lý dở khi tiến trình dừng đột ngột → thất bại (không rõ SAKURA đã xử lý tới đâu). */
  failRunningJobs(runId, message) {
    getDb()
      .prepare(
        `UPDATE test_patient_jobs SET status = 'failed', error_code = 'INTERRUPTED', error_message = ?, finished_at = ?,
                failed_step = CASE WHEN nb_dot_dieu_tri_id IS NOT NULL THEN 'order' ELSE 'reception' END
          WHERE run_id = ? AND status = 'running'`,
      )
      .run(message, nowIso(), runId);
  },

  /**
   * Xóa một batch lượt chạy đã kết thúc và quá hạn (bản ghi chi tiết xóa theo ON DELETE CASCADE).
   * Không bao giờ chạm tới lượt đang chờ/đang chạy. Trả về số lượt đã xóa.
   */
  deleteExpiredBatch(cutoffIso, batchSize) {
    const placeholders = TERMINAL_STATUSES.map(() => '?').join(', ');
    return getDb()
      .prepare(
        `DELETE FROM test_patient_runs WHERE id IN (
           SELECT id FROM test_patient_runs
            WHERE created_at < ? AND status IN (${placeholders})
            LIMIT ?)`,
      )
      .run(cutoffIso, ...TERMINAL_STATUSES, batchSize).changes;
  },
};
