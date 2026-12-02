import { useState } from 'react';
import Modal from '../../../components/Modal.jsx';
import { sitesService } from '../../../services/index.js';
import { ENVIRONMENT_OPTIONS, findBlockedKeyword, urlLooksProd } from '../../../utils/environment.js';

const DEFAULT_LOGIN_PATH = '/api/his/v1/auth/login';
const DEFAULT_GET_PREFIX = '/api/his/v1/files';

export default function SiteFormModal({ site, initialValues, onClose, onSaved }) {
  const isEdit = !!site;
  const [form, setForm] = useState({
    name: site?.name || initialValues?.name || '',
    baseUrl: site?.baseUrl || initialValues?.baseUrl || '',
    username: site?.username || '',
    password: '',
    loginPath: site?.loginPath || DEFAULT_LOGIN_PATH,
    getPathPrefix: site?.getPathPrefix ?? DEFAULT_GET_PREFIX,
    isActive: site?.isActive ?? true,
    isDefault: site?.isDefault ?? false,
    environment: site?.environment || 'UNKNOWN',
  });
  const prodWarning = urlLooksProd(form.baseUrl);
  const blockedKeyword = findBlockedKeyword(form.name, form.baseUrl);
  const envChanged = isEdit && site.allowTestPatients && (form.environment !== site.environment || form.baseUrl.replace(/\/+$/, '') !== site.baseUrl);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const payload = { ...form };
      if (isEdit) delete payload.isActive;
      const saved = isEdit ? await sitesService.update(site.id, payload) : await sitesService.create(payload);
      onSaved(saved, isEdit);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isEdit ? `Sửa site: ${site.name}` : 'Thêm site'}
      onClose={busy ? undefined : onClose}
      width={600}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" form="site-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Đang lưu...' : 'Lưu'}
          </button>
        </>
      }
    >
      <form id="site-form" onSubmit={onSubmit} className="form-grid" autoComplete="off">
        {error && <div className="alert alert-error span-2">{error}</div>}
        <label className="field">
          <span>Tên site *</span>
          <input value={form.name} onChange={set('name')} placeholder="SAKURA TEST" maxLength={100} required />
        </label>
        <label className="field">
          <span>Domain / Base URL *</span>
          <input value={form.baseUrl} onChange={set('baseUrl')} placeholder="http://10.0.2.44:2301" maxLength={500} required />
        </label>
        <label className="field">
          <span>Môi trường *</span>
          <select value={form.environment} onChange={set('environment')}>
            {ENVIRONMENT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <div className="field env-hints">
          {prodWarning && (
            <div className="alert alert-error small">Base URL có dấu hiệu thuộc PROD — site này sẽ không được cấp quyền tạo NB test.</div>
          )}
          {blockedKeyword && (
            <div className="alert alert-error small">
              Tên site hoặc Base URL chứa cụm từ "{blockedKeyword}" — site này sẽ không được tạo người bệnh test.
            </div>
          )}
          {envChanged && (
            <div className="alert alert-warning small">Đổi Base URL/môi trường sẽ thu hồi quyền tạo NB test; cần xác minh lại.</div>
          )}
        </div>
        <label className="field">
          <span>Tên đăng nhập API *</span>
          <input value={form.username} onChange={set('username')} maxLength={100} required autoComplete="off" />
        </label>
        <label className="field">
          <span>Mật khẩu API {isEdit ? '' : '*'}</span>
          <input
            type="password"
            value={form.password}
            onChange={set('password')}
            maxLength={256}
            autoComplete="new-password"
            placeholder={isEdit ? 'Để trống để giữ mật khẩu cũ' : ''}
            required={!isEdit}
          />
        </label>
        <p className="muted small span-2">
          Mật khẩu API được mã hóa AES-256-GCM trước khi lưu và không bao giờ được trả về giao diện. Khi đăng nhập API, hệ thống
          gửi MD5 của mật khẩu (giống Postman Collection).
        </p>

        <button type="button" className="btn-link span-2 left" onClick={() => setShowAdvanced((v) => !v)}>
          {showAdvanced ? '▾' : '▸'} Cấu hình đường dẫn nâng cao
        </button>
        {showAdvanced && (
          <>
            <label className="field">
              <span>Đường dẫn đăng nhập API</span>
              <input value={form.loginPath} onChange={set('loginPath')} placeholder={DEFAULT_LOGIN_PATH} />
            </label>
            <label className="field">
              <span>Tiền tố đường dẫn GET</span>
              <input value={form.getPathPrefix} onChange={set('getPathPrefix')} placeholder={DEFAULT_GET_PREFIX} />
            </label>
            <p className="muted small span-2">
              URL GET = Base URL + Tiền tố + "/" + URL người dùng nhập. Ví dụ:{' '}
              <code>
                {form.baseUrl || 'http://host'}
                {form.getPathPrefix}/dl-bao-cao/...
              </code>
            </p>
          </>
        )}

        <div className="span-2 checkbox-row">
          {!isEdit && (
            <label className="checkbox">
              <input type="checkbox" checked={form.isActive} onChange={set('isActive')} /> Đang hoạt động
            </label>
          )}
          <label className="checkbox">
            <input type="checkbox" checked={form.isDefault} onChange={set('isDefault')} disabled={isEdit && site.isDefault} /> Site mặc định
          </label>
        </div>
      </form>
    </Modal>
  );
}
