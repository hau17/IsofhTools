import { useCallback, useEffect, useState } from 'react';
import ConfirmDialog from '../../../components/ConfirmDialog.jsx';
import Spinner from '../../../components/Spinner.jsx';
import StatusBadge from '../../../components/StatusBadge.jsx';
import { useToast } from '../../../components/Toast.jsx';
import { sitesService } from '../../../services/index.js';
import { formatDateTime } from '../../../utils/format.js';
import SiteFormModal from './SiteFormModal.jsx';
import TestPatientConfigModal from './TestPatientConfigModal.jsx';

export default function SitesPage() {
  const toast = useToast();
  const [sites, setSites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | site
  const [confirm, setConfirm] = useState(null);
  const [tpConfig, setTpConfig] = useState(null);
  const [testing, setTesting] = useState({});
  const [testResults, setTestResults] = useState({});

  const load = useCallback(async () => {
    setError('');
    try {
      setSites(await sitesService.list());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn, successMsg, { rethrow = false } = {}) => {
    try {
      await fn();
      toast.success(successMsg);
      await load();
    } catch (err) {
      toast.error(err.message);
      if (rethrow) throw err;
    }
  };

  const runTest = async (site, kind) => {
    const key = `${site.id}:${kind}`;
    setTesting((t) => ({ ...t, [key]: true }));
    try {
      const res = kind === 'conn' ? await sitesService.testConnection(site.id) : await sitesService.testLogin(site.id);
      setTestResults((r) => ({ ...r, [site.id]: { ...res, kind } }));
    } catch (err) {
      setTestResults((r) => ({ ...r, [site.id]: { ok: false, message: err.message, kind } }));
    } finally {
      setTesting((t) => ({ ...t, [key]: false }));
    }
  };

  if (loading) return <Spinner block />;

  return (
    <div className="card">
      <div className="card-header">
        <h2>Danh sách site</h2>
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
          + Thêm site
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}

      {sites.length === 0 ? (
        <div className="empty-state">Chưa có site nào. Nhấn "Thêm site" để bắt đầu.</div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Tên site</th>
                <th>Domain / Base URL</th>
                <th>Tài khoản API</th>
                <th>Trạng thái</th>
                <th>Môi trường / NB test</th>
                <th>Mặc định</th>
                <th>Cập nhật</th>
                <th className="col-actions">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {sites.map((s) => {
                const test = testResults[s.id];
                return (
                  <tr key={s.id}>
                    <td className="strong">{s.name}</td>
                    <td>
                      <code className="small">{s.baseUrl}</code>
                      <div className="muted small">GET: {s.getPathPrefix || '/'}</div>
                    </td>
                    <td>{s.username}</td>
                    <td>
                      <StatusBadge status={s.status} />
                    </td>
                    <td>
                      <span className={`badge ${s.environment === 'PROD' ? 'badge-danger' : s.environment === 'UNKNOWN' ? 'badge-warning' : 'badge-muted'}`}>
                        {s.environment === 'UNKNOWN' ? 'Chưa xác định' : s.environment}
                      </span>{' '}
                      {s.prodSuspected && <span className="badge badge-danger" title="Base URL có dấu hiệu PROD">URL PROD?</span>}
                      <div className="small" style={{ marginTop: 4 }}>
                        {s.allowTestPatients ? (
                          <span className={s.testPatientEligible ? 'text-success' : 'text-warning'}>
                            {s.testPatientEligible ? '✔ Được tạo NB test' : '⚠ Đã cấp quyền nhưng chưa dùng được'}
                          </span>
                        ) : (
                          <span className="muted">Không tạo NB test</span>
                        )}
                      </div>
                    </td>
                    <td>
                      {s.isDefault ? (
                        <span className="badge badge-primary">★ Mặc định</span>
                      ) : s.status === 'active' ? (
                        <button type="button" className="btn-link" onClick={() => run(() => sitesService.setDefault(s.id), `Đã đặt "${s.name}" làm mặc định.`)}>
                          Đặt mặc định
                        </button>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="small muted">{formatDateTime(s.updatedAt)}</td>
                    <td className="col-actions">
                      <div className="action-group">
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEditing(s)}>
                          Sửa
                        </button>
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setTpConfig(s)}>
                          Cấu hình NB test
                        </button>
                        {s.isLocked ? (
                          <button type="button" className="btn btn-ghost btn-xs" onClick={() => run(() => sitesService.unlock(s.id), `Đã mở khóa "${s.name}".`)}>
                            Mở khóa
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs text-danger"
                            onClick={() =>
                              setConfirm({
                                title: 'Khóa site',
                                message: `Khóa site "${s.name}"? Site sẽ không thể dùng trong GET API cho đến khi mở khóa.`,
                                danger: true,
                                confirmLabel: 'Khóa',
                                action: () => run(() => sitesService.lock(s.id), `Đã khóa "${s.name}".`, { rethrow: true }),
                              })
                            }
                          >
                            Khóa
                          </button>
                        )}
                        {s.isActive ? (
                          <button type="button" className="btn btn-ghost btn-xs" onClick={() => run(() => sitesService.deactivate(s.id), `Đã tắt "${s.name}".`)}>
                            Tắt
                          </button>
                        ) : (
                          <button type="button" className="btn btn-ghost btn-xs" onClick={() => run(() => sitesService.activate(s.id), `Đã bật "${s.name}".`)}>
                            Bật
                          </button>
                        )}
                        <button type="button" className="btn btn-ghost btn-xs" disabled={testing[`${s.id}:conn`]} onClick={() => runTest(s, 'conn')}>
                          {testing[`${s.id}:conn`] ? '...' : 'Test kết nối'}
                        </button>
                        <button type="button" className="btn btn-ghost btn-xs" disabled={testing[`${s.id}:login`]} onClick={() => runTest(s, 'login')}>
                          {testing[`${s.id}:login`] ? '...' : 'Test đăng nhập'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs text-danger"
                          onClick={() =>
                            setConfirm({
                              title: 'Xóa site',
                              message: `Xóa vĩnh viễn site "${s.name}" và thông tin đăng nhập API đã lưu?`,
                              danger: true,
                              confirmLabel: 'Xóa',
                              action: () => run(() => sitesService.remove(s.id), `Đã xóa "${s.name}".`, { rethrow: true }),
                            })
                          }
                        >
                          Xóa
                        </button>
                      </div>
                      {test && (
                        <div className={`test-result ${test.ok ? 'ok' : 'fail'}`}>
                          {test.ok ? '✔' : '✖'} {test.message}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <SiteFormModal
          site={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved, isEdit) => {
            setEditing(null);
            toast.success(isEdit ? `Đã cập nhật "${saved.name}".` : `Đã thêm "${saved.name}".`);
            load();
          }}
        />
      )}
      {tpConfig && (
        <TestPatientConfigModal
          site={tpConfig}
          onClose={() => setTpConfig(null)}
          onSaved={(saved) => {
            setTpConfig(null);
            toast.success(saved.allowTestPatients ? `Đã cấp quyền tạo NB test cho "${saved.siteName}".` : `Đã lưu cấu hình "${saved.siteName}".`);
            load();
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          danger={confirm.danger}
          confirmLabel={confirm.confirmLabel}
          onConfirm={confirm.action}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
