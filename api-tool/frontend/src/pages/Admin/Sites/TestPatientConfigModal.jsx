import { useEffect, useState } from 'react';
import Modal from '../../../components/Modal.jsx';
import Spinner from '../../../components/Spinner.jsx';
import { sitesService } from '../../../services/index.js';

const GROUPS = [
  {
    key: 'common',
    title: 'Thông tin chung (tiếp đón)',
    fields: {
      khoaId: 'Khoa ID',
      quocTichId: 'Quốc tịch ID',
      danTocId: 'Dân tộc ID',
      ngheNghiepId: 'Nghề nghiệp ID',
      quocGiaId: 'Quốc gia ID',
      tinhThanhPhoId: 'Tỉnh/TP ID',
      maTinhThanhPho: 'Mã tỉnh/TP',
      xaPhuongId: 'Xã/Phường ID',
      diaChi: 'Địa chỉ',
    },
  },
  {
    key: 'bhyt',
    title: 'Người bệnh BHYT',
    fields: {
      quayTiepDonId: 'Quầy tiếp đón ID',
      mucHuong: 'Mức hưởng (%)',
      noiDangKyId: 'Nơi đăng ký KCB ID',
      noiGioiThieuId: 'Nơi giới thiệu ID',
      maBhPrefix: 'Tiền tố mã BH',
    },
  },
  { key: 'dv', title: 'Người bệnh không BHYT', fields: { quayTiepDonId: 'Quầy tiếp đón ID', maDoiTuongKcbId: 'Mã đối tượng KCB ID' } },
  {
    key: 'order',
    title: 'Chỉ định dịch vụ khám',
    fields: { phongThucHienId: 'Phòng khám ID', dichVuId: 'Dịch vụ khám ID', bacSiChiDinhId: 'Bác sĩ chỉ định ID', loaiHinhThanhToanId: 'Loại hình thanh toán ID' },
  },
  {
    key: 'deposit',
    title: 'Thu tạm ứng',
    fields: { phuongThucTtId: 'Phương thức TT ID', lyDoTamUngId: 'Lý do tạm ứng ID', nhaTamUngId: 'Nhà tạm ứng ID', quayId: 'Quầy thu ID', caLamViecId: 'Ca làm việc ID' },
  },
  {
    key: 'kiosk',
    title: 'Lấy số kiosk (khi bật)',
    fields: { ngheNghiepId: 'Nghề nghiệp ID', khuVucId: 'Khu vực ID', doiTuong: 'Đối tượng', loaiGiayTo: 'Loại giấy tờ' },
  },
];

const PATH_LABELS = { kiosk: 'Lấy số kiosk', reception: 'Tiếp đón', order: 'Chỉ định dịch vụ', deposit: 'Thu tạm ứng' };

/** Cấp quyền + cấu hình ID nghiệp vụ cho tính năng tạo NB test của một site. */
export default function TestPatientConfigModal({ site, onClose, onSaved }) {
  const [data, setData] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [allow, setAllow] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    sitesService
      .getTestPatientConfig(site.id)
      .then((d) => {
        setData(d);
        setCfg(d.config);
        setAllow(d.allowTestPatients);
      })
      .catch((err) => setError(err.message));
  }, [site.id]);

  const setField = (group, key, type) => (e) => {
    const raw = e.target.value;
    const value = type === 'string' || type === 'prefix' ? raw : raw === '' ? '' : Number(raw);
    setCfg((c) => ({ ...c, [group]: { ...c[group], [key]: value } }));
  };

  const canGrant = data?.grantCheck.eligible;
  const needsConfirm = allow && (!data?.envConfirmedAt || !data?.allowTestPatients);

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (allow && needsConfirm && !confirm) {
      setError('Cần tích xác minh môi trường trước khi cấp quyền.');
      return;
    }
    setBusy(true);
    try {
      const saved = await sitesService.updateTestPatientConfig(site.id, {
        allowTestPatients: allow,
        confirmEnvironment: allow && confirm,
        config: cfg,
      });
      onSaved(saved);
    } catch (err) {
      setError(err.details?.reasons ? err.details.reasons.join(' ') : err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Tạo NB test — ${site.name}`}
      onClose={busy ? undefined : onClose}
      width={820}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button type="submit" form="tp-config-form" className="btn btn-primary" disabled={busy || !cfg}>
            {busy ? 'Đang lưu...' : 'Lưu cấu hình'}
          </button>
        </>
      }
    >
      {!data ? (
        error ? <div className="alert alert-error">{error}</div> : <Spinner block />
      ) : (
        <form id="tp-config-form" onSubmit={onSubmit}>
          {error && <div className="alert alert-error">{error}</div>}
          <div className="tp-permission">
            <div>
              <div className="muted small">Base URL</div>
              <code>{data.baseUrl}</code>
            </div>
            <div>
              <div className="muted small">Môi trường khai báo</div>
              <span className={`badge ${data.environment === 'PROD' ? 'badge-danger' : data.environment === 'UNKNOWN' ? 'badge-warning' : 'badge-info'}`}>
                {data.environment}
              </span>
            </div>
            {data.grantCheck.urlGuess && (
              <div>
                <div className="muted small">Dấu hiệu từ URL</div>
                <span className={`badge ${data.grantCheck.urlGuess === 'PROD' ? 'badge-danger' : 'badge-muted'}`}>{data.grantCheck.urlGuess}</span>
              </div>
            )}
          </div>

          {!canGrant && (
            <div className="alert alert-error">
              Không thể cấp quyền tạo NB test:
              <ul className="reason-list">
                {data.grantCheck.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              Sửa môi trường/Base URL trong form "Sửa site" nếu thông tin chưa đúng.
            </div>
          )}

          <label className="checkbox tp-allow">
            <input type="checkbox" checked={allow} disabled={!canGrant && !allow} onChange={(e) => setAllow(e.target.checked)} />
            <strong>Cho phép tạo người bệnh test</strong>
          </label>
          {allow && needsConfirm && (
            <label className="checkbox tp-confirm">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
              Tôi xác minh site <strong>{data.siteName}</strong> thuộc môi trường <strong>{data.environment}</strong>, không phải PROD.
            </label>
          )}
          {data.envConfirmedAt && data.allowTestPatients && (
            <p className="muted small">Đã xác minh môi trường lúc {new Date(data.envConfirmedAt).toLocaleString('vi-VN')}.</p>
          )}

          <label className="checkbox tp-allow">
            <input type="checkbox" checked={cfg.enableKiosk} onChange={(e) => setCfg((c) => ({ ...c, enableKiosk: e.target.checked }))} />
            Gọi bước <strong>Lấy số kiosk</strong> trước khi tiếp đón (dùng cùng tên, ngày sinh)
          </label>

          <p className="muted small">
            Giá trị mặc định lấy từ Postman Collection "5. SAKURA" (thư mục "tao nguoi benh ngoai tru"). Đổi theo danh mục thực tế của site.
          </p>

          <div className="tp-config-groups">
            {GROUPS.map((g) => (
              <fieldset key={g.key} className="tp-fieldset">
                <legend>{g.title}</legend>
                <div className="tp-fields">
                  {Object.entries(g.fields).map(([key, label]) => {
                    const type = data.schema[g.key][key];
                    const isText = type === 'string' || type === 'prefix';
                    return (
                      <label key={key} className={`field field-sm${key === 'diaChi' ? ' span-all' : ''}`}>
                        <span>{label}</span>
                        <input type={isText ? 'text' : 'number'} value={cfg[g.key][key]} onChange={setField(g.key, key, type)} />
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            <fieldset className="tp-fieldset span-all">
              <legend>Đường dẫn API</legend>
              <div className="tp-fields tp-fields-2">
                {Object.entries(PATH_LABELS).map(([key, label]) => (
                  <label key={key} className="field field-sm">
                    <span>{label}</span>
                    <input value={cfg.paths[key]} onChange={(e) => setCfg((c) => ({ ...c, paths: { ...c.paths, [key]: e.target.value } }))} />
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        </form>
      )}
    </Modal>
  );
}
