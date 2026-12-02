import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import ConfirmDialog from '../../components/ConfirmDialog.jsx';
import Spinner from '../../components/Spinner.jsx';
import { useToast } from '../../components/Toast.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';
import { testPatientsService } from '../../services/index.js';
import { isTestPatientSiteAllowed } from '../../utils/environment.js';
import RunCard, { isActiveRun, RUN_STATUS } from './RunCard.jsx';

const PAGE_SIZE = 20;

const formatMoney = (n) => (Number.isFinite(n) ? n.toLocaleString('vi-VN') : '');
const parseMoney = (s) => {
  const digits = String(s).replace(/\D/g, '');
  return digits ? Number(digits) : NaN;
};

export default function TestPatientsPage() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [sites, setSites] = useState([]);
  const [limits, setLimits] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({ siteId: '', patientType: 'BHYT', count: 5, deposit: '5.000.000', delayMs: 16000 });
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [runs, setRuns] = useState([]);
  const [runsMeta, setRunsMeta] = useState({ page: 1, pageSize: PAGE_SIZE, total: 0 });
  const [filters, setFilters] = useState({ mine: true, siteId: '', status: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [historySites, setHistorySites] = useState([]);
  const [confirmCancel, setConfirmCancel] = useState(null);

  // Lượt đang mở rộng lưu trên URL để tải lại trang / mở tab mới vẫn giữ nguyên.
  const expanded = useMemo(() => new Set((searchParams.get('runs') || '').split(',').filter(Boolean)), [searchParams]);
  const setExpanded = (next) => {
    const params = new URLSearchParams(searchParams);
    if (next.size) params.set('runs', [...next].join(','));
    else params.delete('runs');
    setSearchParams(params, { replace: true });
  };
  const toggle = (id) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  };

  // Danh sách lịch sử: phân trang + lọc ở backend; chỉ dữ liệu tổng hợp, chi tiết NB tải khi mở từng lượt.
  const loadRuns = useCallback(async () => {
    try {
      const { data, meta } = await testPatientsService.listRuns({
        page,
        pageSize: PAGE_SIZE,
        mine: filters.mine ? 1 : undefined,
        siteId: filters.siteId,
        status: filters.status,
        from: filters.from ? new Date(`${filters.from}T00:00:00`).toISOString() : undefined,
        to: filters.to ? new Date(new Date(`${filters.to}T00:00:00`).getTime() + 86400000).toISOString() : undefined,
      });
      setRuns(data);
      setRunsMeta(meta);
    } catch {
      /* giữ danh sách cũ, lần sau thử lại */
    }
  }, [page, filters]);

  useEffect(() => {
    testPatientsService.historySites().then(setHistorySites).catch(() => {});
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [allSites, l] = await Promise.all([testPatientsService.sites(), testPatientsService.limits()]);
        const s = allSites.filter(isTestPatientSiteAllowed);
        setSites(s);
        setLimits(l);
        setForm((f) => ({
          ...f,
          siteId: (s.find((x) => x.isDefault) || s[0])?.id ?? '',
          deposit: formatMoney(l.defaultDepositAmount),
          delayMs: l.defaultDelayMs,
        }));
      } catch (err) {
        setLoadError(err.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  const anyActive = runs.some(isActiveRun);
  useEffect(() => {
    const timer = setInterval(loadRuns, anyActive ? 3000 : 20000);
    return () => clearInterval(timer);
  }, [anyActive, loadRuns]);

  const setFilter = (k) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setFilters((f) => ({ ...f, [k]: value }));
    setPage(1);
  };
  const totalPages = Math.max(1, Math.ceil(runsMeta.total / runsMeta.pageSize));

  const onRunUpdated = useCallback((d) => {
    setRuns((list) => list.map((r) => (r.id === d.id ? { ...r, ...d, jobs: undefined } : r)));
  }, []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    const count = Number(form.count);
    const depositAmount = parseMoney(form.deposit);
    const delayMs = Number(form.delayMs);
    if (!form.siteId) return setFormError('Vui lòng chọn site.');
    const target = sites.find((s) => String(s.id) === String(form.siteId));
    if (!target || !isTestPatientSiteAllowed(target)) {
      return setFormError('Site đã chọn không được phép tạo người bệnh test (PROD hoặc có cụm từ "his").');
    }
    if (!Number.isInteger(count) || count < 1 || count > limits.maxPatientsPerRun) {
      return setFormError(`Số lượng người bệnh phải từ 1 đến ${limits.maxPatientsPerRun}.`);
    }
    if (!Number.isInteger(depositAmount) || depositAmount < 1000 || depositAmount > limits.maxDepositAmount) {
      return setFormError(`Số tiền tạm ứng phải từ 1.000 đến ${formatMoney(limits.maxDepositAmount)} VNĐ.`);
    }
    if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > limits.maxDelayMs) {
      return setFormError(`Delay phải từ 0 đến ${limits.maxDelayMs} ms.`);
    }
    setSubmitting(true);
    try {
      const run = await testPatientsService.createRun({
        siteId: Number(form.siteId),
        patientType: form.patientType,
        count,
        depositAmount,
        delayMs,
      });
      toast.success(run.status === 'queued' && run.queuePosition ? `Đã tạo lượt, đang chờ ở vị trí ${run.queuePosition}.` : 'Đã tạo lượt chạy.');
      setExpanded(new Set([run.id, ...expanded]));
      if (page === 1) loadRuns();
      else setPage(1);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const doCancel = async (run) => {
    try {
      const d = await testPatientsService.cancelRun(run.id);
      onRunUpdated(d);
      toast.info(d.status === 'cancelled' ? 'Đã hủy lượt chạy.' : 'Đang hủy — lượt sẽ dừng sau người bệnh hiện tại.');
    } catch (err) {
      toast.error(err.message);
      throw err;
    }
  };

  const selectedSite = sites.find((s) => String(s.id) === String(form.siteId));

  if (loading) return <Spinner block />;

  return (
    <div className="page page-wide">
      <div className="page-header">
        <div>
          <h1>Tạo người bệnh test</h1>
          <p className="muted">
            Mỗi người bệnh được xử lý tuần tự: {`Tạo NB & tiếp đón → Chỉ định khám → Thu tạm ứng`}. Nhiều lượt có thể chạy song song.
          </p>
        </div>
      </div>

      <form className="card tp-form" onSubmit={onSubmit} noValidate>
        {loadError && <div className="alert alert-error">{loadError}</div>}
        {!loadError && sites.length === 0 && (
          <div className="alert alert-warning">
            Chưa có site nào được cấp quyền tạo người bệnh test.{' '}
            {isAdmin ? <Link to="/admin/sites">Cấu hình trong trang Admin.</Link> : 'Liên hệ Admin để cấp quyền cho site DEV/TEST/UAT.'}
          </div>
        )}
        {formError && <div className="alert alert-error">{formError}</div>}
        <div className="tp-grid">
          <label className="field">
            <span>Site</span>
            <select value={form.siteId} onChange={set('siteId')} disabled={!sites.length}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.environment})
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Loại người bệnh</span>
            <div className="segmented segmented-lg">
              <button type="button" className={form.patientType === 'BHYT' ? 'active' : ''} onClick={() => setForm((f) => ({ ...f, patientType: 'BHYT' }))}>
                Bảo hiểm y tế
              </button>
              <button type="button" className={form.patientType === 'DV' ? 'active' : ''} onClick={() => setForm((f) => ({ ...f, patientType: 'DV' }))}>
                Không BHYT
              </button>
            </div>
          </div>
          <label className="field">
            <span>Số lượng người bệnh (tối đa {limits?.maxPatientsPerRun})</span>
            <input type="number" min={1} max={limits?.maxPatientsPerRun} value={form.count} onChange={set('count')} />
          </label>
          <label className="field">
            <span>Số tiền tạm ứng (VNĐ)</span>
            <input
              inputMode="numeric"
              value={form.deposit}
              onChange={(e) => {
                const n = parseMoney(e.target.value);
                setForm((f) => ({ ...f, deposit: Number.isFinite(n) ? formatMoney(n) : '' }));
              }}
            />
          </label>
          <label className="field">
            <span>Delay giữa các request (ms)</span>
            <input type="number" min={0} max={limits?.maxDelayMs} step={100} value={form.delayMs} onChange={set('delayMs')} />
          </label>
          <div className="field tp-submit">
            <span>&nbsp;</span>
            <button type="submit" className="btn btn-primary" disabled={submitting || !sites.length}>
              {submitting ? 'Đang tạo...' : 'Tạo người bệnh'}
            </button>
          </div>
        </div>
        {selectedSite && (
          <p className="muted small">
            Dữ liệu sẽ được tạo trên <strong>{selectedSite.name}</strong> — môi trường <strong>{selectedSite.environment}</strong>.
          </p>
        )}
      </form>

      <div className="card">
        <div className="card-header">
          <div>
            <h2>Lịch sử lượt chạy</h2>
            {limits?.historyRetentionDays && (
              <span className="muted small">Lịch sử được tự động xóa sau {limits.historyRetentionDays} ngày (không ảnh hưởng dữ liệu trên SAKURA).</span>
            )}
          </div>
          <span className="muted small">{runsMeta.total.toLocaleString('vi-VN')} lượt</span>
        </div>
        <div className="history-filters">
          <label className="checkbox small">
            <input type="checkbox" checked={filters.mine} onChange={setFilter('mine')} /> Chỉ lượt của tôi
          </label>
          <select value={filters.siteId} onChange={setFilter('siteId')} aria-label="Lọc theo site">
            <option value="">Tất cả site</option>
            {historySites.map((s) => (
              <option key={`${s.id}-${s.name}`} value={s.id ?? ''}>
                {s.name}
              </option>
            ))}
          </select>
          <select value={filters.status} onChange={setFilter('status')} aria-label="Lọc theo trạng thái">
            <option value="">Tất cả trạng thái</option>
            {Object.entries(RUN_STATUS).map(([value, s]) => (
              <option key={value} value={value}>
                {s.label}
              </option>
            ))}
          </select>
          <label className="small">
            Từ <input type="date" value={filters.from} onChange={setFilter('from')} />
          </label>
          <label className="small">
            đến <input type="date" value={filters.to} onChange={setFilter('to')} />
          </label>
        </div>
        {runs.length === 0 ? (
          <div className="empty-state">Không có lượt chạy phù hợp.</div>
        ) : (
          <div className="run-list">
            {runs.map((r) => (
              <RunCard
                key={r.id}
                run={r}
                expanded={expanded.has(r.id)}
                canCancel={r.isMine || isAdmin}
                onToggle={() => toggle(r.id)}
                onCancel={(run) => setConfirmCancel(run)}
                onRunUpdated={onRunUpdated}
              />
            ))}
          </div>
        )}
        {totalPages > 1 && (
          <div className="pagination">
            <button type="button" className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
              ‹ Trước
            </button>
            <span className="small">
              Trang {page} / {totalPages}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
              Sau ›
            </button>
          </div>
        )}
      </div>

      {confirmCancel && (
        <ConfirmDialog
          title="Hủy lượt chạy"
          message={
            confirmCancel.status === 'queued'
              ? 'Hủy lượt đang chờ? Chưa có người bệnh nào được tạo.'
              : 'Hủy lượt đang chạy? Người bệnh đang xử lý sẽ được hoàn tất, các người bệnh còn lại bị bỏ qua.'
          }
          danger
          confirmLabel="Hủy lượt"
          onConfirm={() => doCancel(confirmCancel)}
          onClose={() => setConfirmCancel(null)}
        />
      )}
    </div>
  );
}
