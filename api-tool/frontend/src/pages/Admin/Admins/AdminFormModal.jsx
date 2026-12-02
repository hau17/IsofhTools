import { useState } from 'react';
import Modal from '../../../components/Modal.jsx';
import { adminsService } from '../../../services/index.js';

export const PASSWORD_HINT = 'Tối thiểu 10 ký tự, gồm ít nhất 3 trong 4 nhóm: chữ thường, chữ hoa, chữ số, ký tự đặc biệt.';

export default function AdminFormModal({ admin, onClose, onSaved }) {
  const isEdit = !!admin;
  const [form, setForm] = useState({
    username: admin?.username || '',
    displayName: admin?.displayName || '',
    password: '',
    confirm: '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!isEdit && form.password !== form.confirm) {
      setError('Mật khẩu nhập lại không khớp.');
      return;
    }
    setBusy(true);
    try {
      const saved = isEdit
        ? await adminsService.update(admin.id, { username: form.username, displayName: form.displayName })
        : await adminsService.create({ username: form.username, displayName: form.displayName, password: form.password });
      onSaved(saved, isEdit);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isEdit ? `Sửa tài khoản: ${admin.username}` : 'Thêm tài khoản Admin'}
      onClose={busy ? undefined : onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" form="admin-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu...' : 'Lưu'}
          </button>
        </>
      }
    >
      <form id="admin-form" onSubmit={onSubmit} className="form-stack" autoComplete="off">
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field">
          <span>Tên đăng nhập *</span>
          <input value={form.username} onChange={set('username')} maxLength={50} required autoComplete="off" />
        </label>
        <label className="field">
          <span>Tên hiển thị *</span>
          <input value={form.displayName} onChange={set('displayName')} maxLength={100} required />
        </label>
        {!isEdit && (
          <>
            <label className="field">
              <span>Mật khẩu *</span>
              <input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" required />
            </label>
            <label className="field">
              <span>Nhập lại mật khẩu *</span>
              <input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" required />
            </label>
            <p className="muted small">{PASSWORD_HINT}</p>
          </>
        )}
      </form>
    </Modal>
  );
}
