import { useState } from 'react';
import Modal from '../../../components/Modal.jsx';
import { adminsService } from '../../../services/index.js';
import { PASSWORD_HINT } from './AdminFormModal.jsx';

export default function ResetPasswordModal({ admin, onClose, onDone }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Mật khẩu nhập lại không khớp.');
      return;
    }
    setBusy(true);
    try {
      await adminsService.resetPassword(admin.id, password);
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Đặt lại mật khẩu: ${admin.username}`}
      onClose={busy ? undefined : onClose}
      width={460}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" form="reset-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu...' : 'Đặt lại mật khẩu'}
          </button>
        </>
      }
    >
      <form id="reset-form" onSubmit={onSubmit} className="form-stack">
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field">
          <span>Mật khẩu mới</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" autoFocus />
        </label>
        <label className="field">
          <span>Nhập lại mật khẩu mới</span>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </label>
        <p className="muted small">{PASSWORD_HINT} Các phiên đăng nhập khác của tài khoản này sẽ bị đăng xuất.</p>
      </form>
    </Modal>
  );
}
