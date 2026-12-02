import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import ResponseViewer from '../../components/ResponseViewer.jsx';
import Spinner from '../../components/Spinner.jsx';
import { useToast } from '../../components/Toast.jsx';
import VpnIndicator from '../../components/VpnIndicator.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';
import { useVpnStatus } from '../../hooks/useVpnStatus.js';
import { toolsService } from '../../services/index.js';
import { formatDuration } from '../../utils/format.js';
import { DEFAULT_FILES_PREFIX, previewReadUrl } from '../../utils/readUrl.js';
import SiteFormModal from '../Admin/Sites/SiteFormModal.jsx';

const CUSTOM = 'custom';

const ERROR_TITLES = {
  VPN_DISCONNECTED: 'Chưa kết nối VPN',
  SITE_LOCKED: 'Site đã bị khóa',
  SITE_INACTIVE: 'Site ngừng hoạt động',
  SITE_NOT_FOUND: 'Site không tồn tại',
  SITE_LOGIN_FAILED: 'Đăng nhập API thất bại',
  SITE_LOGIN_NO_TOKEN: 'Đăng nhập API thất bại',
  SITE_LOGIN_TIMEOUT: 'Đăng nhập API quá thời gian',
  SITE_LOGIN_NETWORK_ERROR: 'Không kết nối được API',
  SITE_CREDENTIAL_ERROR: 'Lỗi cấu hình site',
  UPSTREAM_TIMEOUT: 'API timeout',
  UPSTREAM_NETWORK_ERROR: 'Lỗi kết nối API',
  RESPONSE_TOO_LARGE: 'File quá lớn',
  REDIRECT_BLOCKED: 'Chuyển hướng bị chặn',
  ABSOLUTE_URL_NOT_ALLOWED: 'URL không hợp lệ',
  UNSUPPORTED_SCHEME: 'URL không hợp lệ',
  URL_DOMAIN_MISMATCH: 'URL khác domain của Site',
  INVALID_URL: 'URL không hợp lệ',
  URL_OUT_OF_SCOPE: 'URL không hợp lệ',
  INVALID_QUERY: 'Query params không hợp lệ',
  INVALID_TOKEN: 'Bearer Token không hợp lệ',
  INVALID_BASE_URL: 'Tên miền không hợp lệ',
  BLOCKED_HOST: 'Domain bị chặn',
  CUSTOM_TARGET_NOT_ALLOWED: 'Domain không được phép',
  CUSTOM_TARGET_DNS_ERROR: 'Không phân giải được tên miền',
  CUSTOM_SITE_DISABLED: 'Site khác đang bị tắt',
  TOO_MANY_REQUESTS: 'Gửi quá nhanh',
};

const SITE_GONE_CODES = ['SITE_LOCKED', 'SITE_INACTIVE', 'SITE_NOT_FOUND'];

const PLACEHOLDERS = {
  file: 'dl-bao-cao/2026-12-02/3d540665-ee5c-4486-b532-14934c04dbce.gz',
  api: 'api/his/v1/nb-dot-dieu-tri/tong-tien/2109711',
};

function pickDefault(sites, currentId) {
  if (currentId === CUSTOM) return CUSTOM;
  if (currentId && sites.some((s) => s.id === currentId)) return currentId;
  return (sites.find((s) => s.isDefault) || sites[0])?.id ?? null;
}

export default function GetApiPage() {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const [sites, setSites] = useState([]);
  const [customEnabled, setCustomEnabled] = useState(true);
  const [sitesLoading, setSitesLoading] = useState(true);
  const [sitesError, setSitesError] = useState('');
  const [siteId, setSiteId] = useState(null);
  const [custom, setCustom] = useState({ baseUrl: '', token: '' });
  const [showToken, setShowToken] = useState(false);
  const [mode, setMode] = useState('file');
  // Mỗi phương thức giữ đường dẫn riêng: chuyển qua lại không mất dữ liệu đã nhập.
  const [paths, setPaths] = useState({ file: '', api: '' });
  const [params, setParams] = useState([]);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [lastRequest, setLastRequest] = useState(null);
  const [error, setError] = useState(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [saveAsSite, setSaveAsSite] = useState(false);
  const abortRef = useRef(null);
  const isCustom = siteId === CUSTOM;
  const vpn = useVpnStatus(isCustom ? null : siteId);

  const loadSites = useCallback(async (selectId) => {
    setSitesLoading(true);
    setSitesError('');
    try {
      const { data, meta } = await toolsService.sites();
      setSites(data);
      setCustomEnabled(meta?.customSiteEnabled !== false);
      setSiteId((cur) => pickDefault(data, selectId ?? cur));
    } catch (err) {
      setSitesError(err.message);
    } finally {
      setSitesLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSites();
    return () => abortRef.current?.abort();
  }, [loadSites]);

  const selectedSite = sites.find((s) => s.id === siteId);
  const baseUrl = isCustom ? custom.baseUrl : selectedSite?.baseUrl;
  const filesPrefix = isCustom ? DEFAULT_FILES_PREFIX : selectedSite?.getPathPrefix || DEFAULT_FILES_PREFIX;
  const input = paths[mode];
  const activeParams = mode === 'api' ? params : [];
  const preview = useMemo(
    () => previewReadUrl({ baseUrl, mode, filesPrefix, input, queryParams: activeParams }),
    [baseUrl, mode, filesPrefix, input, activeParams],
  );

  const target = isCustom ? { customSite: { baseUrl: custom.baseUrl.trim(), token: custom.token } } : { siteId };
  const canSend = !!siteId && !!input.trim() && !preview.error && (!isCustom || (custom.baseUrl.trim() && custom.token.trim()));

  const runRequest = async (req) => {
    setSending(true);
    setError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const data = await toolsService.read(req, controller.signal);
      setResult(data);
      setLastRequest(req);
      if (data.vpn && !isCustom) vpn.setStatus((s) => ({ ...(s || {}), status: data.vpn.status }));
    } catch (err) {
      if (err.name === 'AbortError') return;
      setResult(null);
      setError(err);
      if (err.code === 'VPN_DISCONNECTED' && err.details?.vpn) vpn.setStatus(err.details.vpn);
      if (SITE_GONE_CODES.includes(err.code)) loadSites();
    } finally {
      setSending(false);
      abortRef.current = null;
    }
  };

  const onSubmit = (e) => {
    e.preventDefault();
    if (!canSend || sending) return;
    runRequest({ target, mode, url: input.trim(), queryParams: activeParams.filter((p) => p.key.trim()) });
  };

  const onTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await toolsService.testConnection(target));
    } catch (err) {
      setTestResult({ ok: false, checks: [{ name: 'Kiểm tra', ok: false, message: err.message }] });
    } finally {
      setTesting(false);
    }
  };

  const changeSite = (value) => {
    setSiteId(value === CUSTOM ? CUSTOM : Number(value));
    setTestResult(null);
  };

  const setParam = (idx, field, value) => setParams((list) => list.map((p, i) => (i === idx ? { ...p, [field]: value } : p)));

  return (
    <div className="page page-wide">
      <div className="page-header">
        <div>
          <h1>Đọc dữ liệu</h1>
          <p className="muted">Chọn Site → phương thức đọc → nhập đường dẫn → Lấy dữ liệu. Token được quản lý ở backend, không hiển thị trên giao diện.</p>
        </div>
        {!isCustom && <VpnIndicator status={vpn.status} checking={vpn.checking} onRefresh={vpn.refresh} />}
      </div>

      <form className="card read-card" onSubmit={onSubmit} autoComplete="off">
        {sitesError && (
          <div className="alert alert-error">
            Không tải được danh sách site: {sitesError}{' '}
            <button type="button" className="btn-link" onClick={() => loadSites()}>
              Thử lại
            </button>
          </div>
        )}
        {!sitesLoading && !sitesError && sites.length === 0 && (
          <div className="alert alert-warning">
            Chưa có Site nào đang hoạt động trong danh mục.{' '}
            {isAdmin ? <Link to="/admin/sites">Thêm site trong trang Admin.</Link> : 'Bạn có thể dùng "Site khác" hoặc liên hệ Admin.'}
          </div>
        )}

        <div className="read-grid">
          <label className="field">
            <span>Site</span>
            <select value={siteId ?? ''} onChange={(e) => changeSite(e.target.value)} disabled={sitesLoading || sending}>
              {sitesLoading && <option value="">Đang tải...</option>}
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.isDefault ? ' (mặc định)' : ''}
                </option>
              ))}
              {customEnabled && <option value={CUSTOM}>Site khác (tự nhập tên miền và token)</option>}
            </select>
          </label>
          <div className="field">
            <span>Tên miền (Base URL)</span>
            {isCustom ? (
              <input
                value={custom.baseUrl}
                onChange={(e) => setCustom((c) => ({ ...c, baseUrl: e.target.value }))}
                placeholder="http://172.16.95.20:2301"
                spellCheck={false}
              />
            ) : (
              <div className="readonly-field" title="Lấy tự động từ danh mục Site">
                {selectedSite?.baseUrl || '—'}
                <span className="muted small"> · Bearer Token tự động</span>
              </div>
            )}
          </div>
        </div>

        {isCustom && (
          <div className="read-grid custom-token">
            <div className="field">
              <span>Bearer Token</span>
              <div className="token-input">
                <input
                  type={showToken ? 'text' : 'password'}
                  value={custom.token}
                  onChange={(e) => setCustom((c) => ({ ...c, token: e.target.value }))}
                  placeholder="Dán token (có thể kèm tiền tố Bearer)"
                  autoComplete="off"
                  spellCheck={false}
                />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowToken((v) => !v)}>
                  {showToken ? 'Ẩn' : 'Hiện'}
                </button>
              </div>
              <small className="muted">Chỉ dùng cho lần đọc hiện tại, không lưu vào trình duyệt hay database.</small>
            </div>
            <div className="field custom-actions">
              <span>&nbsp;</span>
              {isAdmin ? (
                <button type="button" className="btn btn-ghost" onClick={() => setSaveAsSite(true)} disabled={!custom.baseUrl.trim()}>
                  Lưu thành Site mới…
                </button>
              ) : (
                <small className="muted">Muốn dùng lâu dài: nhờ Admin khai báo Site (tài khoản/mật khẩu API) trong trang Admin.</small>
              )}
            </div>
          </div>
        )}

        <div className="field">
          <span>Phương thức đọc</span>
          <div className="segmented segmented-lg mode-switch">
            <button type="button" className={mode === 'file' ? 'active' : ''} onClick={() => setMode('file')}>
              Đọc file báo cáo (.gz)
            </button>
            <button type="button" className={mode === 'api' ? 'active' : ''} onClick={() => setMode('api')}>
              Đọc dữ liệu API (JSON)
            </button>
          </div>
        </div>

        <label className="field">
          <span>{mode === 'file' ? 'Mã đường dẫn file báo cáo (phần sau /api/his/v1/files/)' : 'Đường dẫn API (phần sau tên miền) hoặc URL đầy đủ'}</span>
          <div className="url-input">
            <span className="method-badge">GET</span>
            <input
              value={input}
              onChange={(e) => setPaths((p) => ({ ...p, [mode]: e.target.value }))}
              placeholder={PLACEHOLDERS[mode]}
              spellCheck={false}
              maxLength={4096}
              disabled={sending}
            />
          </div>
        </label>

        {mode === 'api' && (
          <div className="field">
            <span>
              Query Params{' '}
              <button type="button" className="btn-link small" onClick={() => setParams((l) => [...l, { key: '', value: '' }])}>
                + Thêm
              </button>
            </span>
            {params.length === 0 && <small className="muted">Không bắt buộc. Có thể ghi trực tiếp sau dấu "?" trong đường dẫn.</small>}
            {params.map((p, idx) => (
              <div key={idx} className="param-row">
                <input placeholder="key" value={p.key} onChange={(e) => setParam(idx, 'key', e.target.value)} />
                <input placeholder="value" value={p.value} onChange={(e) => setParam(idx, 'value', e.target.value)} />
                <button type="button" className="icon-btn" onClick={() => setParams((l) => l.filter((_, i) => i !== idx))} aria-label="Xóa param">
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <div className={`url-preview${preview.error ? ' has-error' : ''}`}>
          <span className="muted small">URL dự kiến:</span>{' '}
          {preview.error ? <span className="text-danger small">{preview.error}</span> : <code>{preview.url || '—'}</code>}
        </div>

        <div className="read-actions">
          <button type="submit" className="btn btn-primary btn-send" disabled={!canSend || sending}>
            {sending ? <Spinner label="Đang lấy" /> : 'Lấy dữ liệu'}
          </button>
          {sending && (
            <button type="button" className="btn btn-ghost" onClick={() => abortRef.current?.abort()}>
              Hủy
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onTest} disabled={testing || !siteId || (isCustom && !custom.baseUrl.trim())}>
            {testing ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
          </button>
          {testResult && (
            <div className="test-inline">
              {testResult.checks.map((c) => (
                <div key={c.name} className={c.ok === false ? 'text-danger' : c.ok ? 'text-success' : 'muted'}>
                  {c.ok === false ? '✖' : c.ok ? '✔' : 'ℹ'} {c.name}: {c.message}
                </div>
              ))}
            </div>
          )}
        </div>
        {sending && <p className="muted small">Đang kiểm tra VPN → xác thực → gửi GET → giải nén & xử lý dữ liệu...</p>}
      </form>

      {error && (
        <div className={`card error-card ${error.code === 'VPN_DISCONNECTED' ? 'error-vpn' : ''}`}>
          <h3>{ERROR_TITLES[error.code] || 'Không thực hiện được request'}</h3>
          <p>{error.message}</p>
          {error.details?.fullUrl && (
            <p className="muted small">
              URL: <code>{error.details.fullUrl}</code>
              {error.details.durationMs !== undefined && <> · {formatDuration(error.details.durationMs)}</>}
            </p>
          )}
          {error.code === 'VPN_DISCONNECTED' && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={vpn.refresh}>
              Kiểm tra lại VPN
            </button>
          )}
        </div>
      )}

      {result && (
        <ResponseViewer
          result={result}
          reloading={sending}
          onReload={lastRequest ? () => runRequest(lastRequest) : undefined}
          onClear={() => {
            setResult(null);
            setLastRequest(null);
          }}
        />
      )}

      {saveAsSite && (
        <SiteFormModal
          initialValues={{ baseUrl: custom.baseUrl.trim() }}
          onClose={() => setSaveAsSite(false)}
          onSaved={(saved) => {
            setSaveAsSite(false);
            toast.success(`Đã thêm Site "${saved.name}". Token tự động lấy theo tài khoản API đã khai báo.`);
            loadSites(saved.id);
          }}
        />
      )}
    </div>
  );
}
