import { useCallback, useEffect, useState } from 'react';
import ConfirmDialog from '../../../components/ConfirmDialog.jsx';
import Spinner from '../../../components/Spinner.jsx';
import StatusBadge from '../../../components/StatusBadge.jsx';
import { useToast } from '../../../components/Toast.jsx';
import { useAuth } from '../../../hooks/useAuth.jsx';
import { adminsService } from '../../../services/index.js';
import { formatDateTime } from '../../../utils/format.js';
import AdminFormModal from './AdminFormModal.jsx';
import ResetPasswordModal from './ResetPasswordModal.jsx';

export default function AdminsPage() {
  const toast = useToast();
  const { user, refresh } = useAuth();
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [resetting, setResetting] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setAdmins(await adminsService.list());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn, msg, { rethrow = false } = {}) => {
    try {
      await fn();
      toast.success(msg);
      await load();
    } catch (err) {
      toast.error(err.message);
      if (rethrow) throw err;
    }
  };

  const activeCount = admins.filter((a) => a.isActive).length;

  if (loading) return <Spinner block />;

  return (
    <div className="card">
      <div className="card-header">
        <h2>Tài khoản Admin</h2>
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
          + Thêm tài khoản
        </button>
      </div>
      {error && <div className="alert alert-error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Tên đăng nhập</th>
              <th>Tên hiển thị</th>
              <th>Trạng thái</th>
              <th>Đăng nhập gần nhất</th>
              <th>Ngày tạo</th>
              <th>Ngày cập nhật</th>
              <th className="col-actions">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {admins.map((a) => {
              const isSelf = a.id === user?.id;
              const isLastActive = a.isActive && activeCount <= 1;
              return (
                <tr key={a.id}>
                  <td className="muted">{a.id}</td>
                  <td className="strong">
                    {a.username} {isSelf && <span className="badge badge-primary">Bạn</span>}
                  </td>
                  <td>{a.displayName}</td>
                  <td>
                    <StatusBadge status={a.isActive ? 'active' : 'locked'} />
                  </td>
                  <td className="small">{formatDateTime(a.lastLoginAt)}</td>
                  <td className="small muted">{formatDateTime(a.createdAt)}</td>
                  <td className="small muted">{formatDateTime(a.updatedAt)}</td>
                  <td className="col-actions">
                    <div className="action-group">
                      <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEditing(a)}>
                        Sửa
                      </button>
                      <button type="button" className="btn btn-ghost btn-xs" onClick={() => setResetting(a)}>
                        Đặt lại mật khẩu
                      </button>
                      {a.isActive ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs text-danger"
                          disabled={isSelf || isLastActive}
                          title={isSelf ? 'Không thể tự khóa' : isLastActive ? 'Không thể khóa Admin cuối cùng' : ''}
                          onClick={() =>
                            setConfirm({
                              title: 'Khóa tài khoản',
                              message: `Khóa tài khoản "${a.username}"? Mọi phiên đăng nhập của tài khoản này sẽ bị hủy ngay.`,
                              confirmLabel: 'Khóa',
                              action: () => run(() => adminsService.lock(a.id), `Đã khóa "${a.username}".`, { rethrow: true }),
                            })
                          }
                        >
                          Khóa
                        </button>
                      ) : (
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => run(() => adminsService.unlock(a.id), `Đã mở khóa "${a.username}".`)}>
                          Mở khóa
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs text-danger"
                        disabled={isSelf || isLastActive}
                        onClick={() =>
                          setConfirm({
                            title: 'Xóa tài khoản',
                            message: `Xóa vĩnh viễn tài khoản "${a.username}"?`,
                            confirmLabel: 'Xóa',
                            action: () => run(() => adminsService.remove(a.id), `Đã xóa "${a.username}".`, { rethrow: true }),
                          })
                        }
                      >
                        Xóa
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editing && (
        <AdminFormModal
          admin={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved, isEdit) => {
            setEditing(null);
            toast.success(isEdit ? `Đã cập nhật "${saved.username}".` : `Đã tạo tài khoản "${saved.username}".`);
            load();
            if (isEdit && saved.id === user?.id) refresh();
          }}
        />
      )}
      {resetting && (
        <ResetPasswordModal
          admin={resetting}
          onClose={() => setResetting(null)}
          onDone={() => {
            toast.success(`Đã đặt lại mật khẩu cho "${resetting.username}".`);
            setResetting(null);
            load();
          }}
        />
      )}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          message={confirm.message}
          danger
          confirmLabel={confirm.confirmLabel}
          onConfirm={confirm.action}
          onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
