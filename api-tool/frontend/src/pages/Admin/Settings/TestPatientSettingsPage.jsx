import { useEffect, useState } from 'react';
import Spinner from '../../../components/Spinner.jsx';
import { useToast } from '../../../components/Toast.jsx';
import { settingsService } from '../../../services/index.js';

export default function TestPatientSettingsPage() {
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [queue, setQueue] = useState(null);
  const [values, setValues] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = (d) => {
    setItems(d.settings);
    setQueue(d.queue);
    setValues(Object.fromEntries(d.settings.map((s) => [s.key, String(s.value)])));
  };

  useEffect(() => {
    settingsService.getTestPatients().then(apply).catch((err) => setError(err.message));
  }, []);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const payload = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Number(v)]));
      apply(await settingsService.updateTestPatients(payload));
      toast.success('Đã lưu cấu hình.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!items) return error ? <div className="alert alert-error">{error}</div> : <Spinner block />;

  return (
    <form className="card" onSubmit={onSubmit}>
      <div className="card-header">
        <h2>Giới hạn tạo người bệnh test</h2>
        {queue && (
          <span className="muted small">
            Hiện tại: {queue.running}/{queue.limit} lượt đang chạy · {queue.queued} lượt chờ
          </span>
        )}
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="settings-grid">
        {items.map((s) => (
          <label key={s.key} className="field">
            <span>{s.label}</span>
            {s.allowed ? (
              <select value={values[s.key]} onChange={(e) => setValues((v) => ({ ...v, [s.key]: e.target.value }))}>
                {s.allowed.map((n) => (
                  <option key={n} value={String(n)}>
                    {n}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="number"
                min={s.min}
                max={s.max}
                value={values[s.key]}
                onChange={(e) => setValues((v) => ({ ...v, [s.key]: e.target.value }))}
              />
            )}
            <small className="muted">
              {s.allowed ? `Chọn ${s.allowed.join(' / ')}` : `Từ ${s.min.toLocaleString('vi-VN')} đến ${s.max.toLocaleString('vi-VN')}`} · mặc định{' '}
              {s.default.toLocaleString('vi-VN')}
              {s.key === 'historyRetentionDays' && ' · chỉ xóa lịch sử trong ứng dụng, không xóa dữ liệu trên SAKURA'}
            </small>
          </label>
        ))}
      </div>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? 'Đang lưu...' : 'Lưu cấu hình'}
      </button>
    </form>
  );
}
