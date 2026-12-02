import { useCallback, useEffect, useState } from 'react';
import { testPatientsService } from '../../services/index.js';
import { formatDateTime } from '../../utils/format.js';

export const RUN_STATUS = {
  queued: { label: 'Đang chờ', cls: 'badge-muted' },
  running: { label: 'Đang chạy', cls: 'badge-info' },
  completed: { label: 'Hoàn thành', cls: 'badge-success' },
  partial: { label: 'Hoàn thành một phần', cls: 'badge-warning' },
  failed: { label: 'Thất bại', cls: 'badge-danger' },
  cancelled: { label: 'Đã hủy', cls: 'badge-muted' },
  interrupted: { label: 'Bị gián đoạn', cls: 'badge-danger' },
};

const STEP_STATUS = {
  pending: { label: 'Chưa chạy', cls: 'step-pending' },
  not_run: { label: 'Chưa chạy', cls: 'step-pending' },
  disabled: { label: 'Không dùng', cls: 'step-disabled' },
  running: { label: 'Đang chạy', cls: 'step-running' },
  success: { label: 'Thành công', cls: 'step-success' },
  failed: { label: 'Thất bại', cls: 'step-failed' },
};

const JOB_STATUS = {
  pending: { label: 'Chờ xử lý', cls: 'step-pending' },
  running: { label: 'Đang xử lý', cls: 'step-running' },
  success: { label: 'Thành công', cls: 'step-success' },
  failed: { label: 'Thất bại', cls: 'step-failed' },
  skipped: { label: 'Bỏ qua', cls: 'step-disabled' },
};

export const isActiveRun = (run) => run.status === 'queued' || run.status === 'running';

function StepCell({ step }) {
  const s = STEP_STATUS[step.status] || { label: step.status, cls: 'step-pending' };
  const title = step.uncertain ? 'Không rõ SAKURA đã xử lý hay chưa — kiểm tra trước khi tạo lại.' : step.code || '';
  return (
    <td>
      <span className={`step ${s.cls}`} title={title}>
        {s.label}
        {step.uncertain ? ' (?)' : ''}
      </span>
    </td>
  );
}

/** Thẻ một lượt chạy: tóm tắt + tiến độ; mở rộng để xem bảng chi tiết từng người bệnh. */
export default function RunCard({ run, expanded, canCancel, onToggle, onCancel, onRunUpdated }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const status = RUN_STATUS[run.status] || { label: run.status, cls: 'badge-muted' };
  const progress = run.total ? Math.round((run.processed / run.total) * 100) : 0;
  const active = isActiveRun(run);

  const load = useCallback(async () => {
    try {
      const d = await testPatientsService.getRun(run.id);
      setDetail(d);
      setError('');
      onRunUpdated?.(d);
    } catch (err) {
      setError(err.message);
    }
  }, [run.id, onRunUpdated]);

  useEffect(() => {
    if (!expanded) return undefined;
    load();
    if (!active) return undefined;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [expanded, active, load]);

  const jobs = detail?.jobs || [];
  const kioskUsed = detail?.steps?.includes('kiosk');
  const waiting = active ? Math.max(0, run.total - jobs.length) : 0;

  return (
    <div className={`run-card${expanded ? ' expanded' : ''}`}>
      <button type="button" className="run-summary" onClick={onToggle} aria-expanded={expanded}>
        <div className="run-main">
          <div className="run-title">
            <span className={`badge ${status.cls}`}>{status.label}</span>
            <strong>{run.siteName}</strong>
            <span className="badge badge-primary">{run.patientType === 'BHYT' ? 'BHYT' : 'Không BHYT'}</span>
            {run.isMine && <span className="muted small">· của bạn</span>}
            {run.queuePosition && <span className="muted small">· vị trí chờ {run.queuePosition}</span>}
          </div>
          <div className="run-meta muted small">
            {formatDateTime(run.createdAt)} · Run ID <code>{run.id}</code>
            {detail && (
              <>
                {' '}
                · Tạm ứng {detail.depositAmount.toLocaleString('vi-VN')} đ · Delay {detail.delayMs} ms
              </>
            )}
          </div>
        </div>
        <div className="run-stats">
          <div className="progress" aria-label={`Tiến độ ${progress}%`}>
            <div className={`progress-bar ${run.failCount ? 'has-fail' : ''}`} style={{ width: `${progress}%` }} />
          </div>
          <div className="small">
            {run.processed}/{run.total} · <span className="text-success">✔ {run.successCount}</span> ·{' '}
            <span className="text-danger">✖ {run.failCount}</span>
            {run.notRunCount > 0 && <span className="muted"> · {run.notRunCount} không thực hiện</span>}
          </div>
        </div>
        <span className="run-chevron">{expanded ? '▾' : '▸'}</span>
      </button>

      {expanded && (
        <div className="run-detail">
          {run.message && <div className={`alert ${['failed', 'interrupted'].includes(run.status) ? 'alert-error' : 'alert-info'}`}>{run.message}</div>}
          {error && <div className="alert alert-error">{error}</div>}
          {active && canCancel && !run.cancelRequested && (
            <div className="run-actions">
              <button type="button" className="btn btn-ghost btn-sm text-danger" onClick={() => onCancel(run)}>
                Hủy lượt chạy
              </button>
            </div>
          )}
          {!detail ? (
            <p className="muted small">Đang tải...</p>
          ) : (
            <div className="table-wrap">
              <table className="table table-compact">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Người bệnh</th>
                    {kioskUsed && <th>Lấy số</th>}
                    <th>Tạo NB / Tiếp đón</th>
                    <th>Chỉ định</th>
                    <th>Tạm ứng</th>
                    <th>Kết quả</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => {
                    const js = JOB_STATUS[j.status] || { label: j.status, cls: 'step-pending' };
                    return (
                      <tr key={j.seq}>
                        <td className="muted">{j.seq}</td>
                        <td>
                          <div className="strong">{j.tenNb}</div>
                          {(j.maNb || j.maBh) && (
                            <div className="muted small">
                              {j.maNb && <>Mã NB {j.maNb} · Mã HS {j.maHoSo}</>}
                              {j.maBh && <> · BH {j.maBh}</>}
                              {j.soPhieuTamUng && <> · Phiếu TU {j.soPhieuTamUng}</>}
                            </div>
                          )}
                        </td>
                        {kioskUsed && <StepCell step={j.steps.kiosk} />}
                        <StepCell step={j.steps.reception} />
                        <StepCell step={j.steps.order} />
                        <StepCell step={j.steps.deposit} />
                        <td>
                          <span className={`step ${js.cls}`}>{js.label}</span>
                          {j.errorMessage && (
                            <div className="job-error small">
                              {j.errorCode && <code>{j.errorCode}</code>} {j.errorMessage}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {waiting > 0 && (
                    <tr>
                      <td className="muted">…</td>
                      <td colSpan={kioskUsed ? 6 : 5} className="muted small">
                        {waiting} người bệnh đang chờ xử lý (dữ liệu được sinh khi tới lượt).
                      </td>
                    </tr>
                  )}
                  {!active && run.notRunCount > 0 && (
                    <tr>
                      <td className="muted">—</td>
                      <td colSpan={kioskUsed ? 6 : 5} className="muted small">
                        {run.notRunCount} người bệnh không được thực hiện (lượt bị hủy/dừng) — không có dữ liệu nào được gửi lên SAKURA.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
