import { useEffect, useRef, useState } from 'react';
import { copyText, downloadText, filenameFromUrl, formatBytes, formatDuration } from '../utils/format.js';
import CodeViewer from './CodeViewer/CodeViewer.jsx';
import JsonExplorer from './JsonExplorer/JsonExplorer.jsx';
import { HttpStatusBadge } from './StatusBadge.jsx';
import { useToast } from './Toast.jsx';

const KIND_LABEL = {
  json: 'JSON',
  text: 'Text',
  empty: 'Rỗng',
  binary: 'Nhị phân',
  error: 'Lỗi xử lý',
};

function InfoItem({ label, children, wide }) {
  return (
    <div className={`info-item${wide ? ' info-wide' : ''}`}>
      <div className="info-label">{label}</div>
      <div className="info-value">{children}</div>
    </div>
  );
}

/** Hiển thị kết quả GET API: thông tin request/response + JSON viewer có tìm kiếm. */
export default function ResponseViewer({ result, onReload, onClear, reloading }) {
  const { request, response } = result;
  const toast = useToast();
  const viewerRef = useRef(null);
  const searchRef = useRef(null);
  const hasBody = ['json', 'text'].includes(response.kind) && response.body;
  const isJson = response.kind === 'json';
  // Đọc dữ liệu API mặc định mở cây JSON để tra cứu key; đọc file báo cáo giữ giao diện cũ.
  const initialMode = isJson ? (request.mode === 'api' ? 'tree' : 'json') : 'raw';
  const [mode, setMode] = useState(initialMode);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchCount, setMatchCount] = useState(0);
  const [current, setCurrent] = useState(-1);

  const content = mode === 'raw' ? (response.raw ?? response.body) : response.body;

  useEffect(() => {
    setMode(initialMode);
    setQuery('');
  }, [result, initialMode]);

  // Tìm kiếm (debounce) mỗi khi từ khóa, chế độ hoặc nội dung thay đổi.
  useEffect(() => {
    const t = setTimeout(() => {
      const count = viewerRef.current?.search(query, caseSensitive) ?? 0;
      setMatchCount(count);
      if (count > 0) {
        setCurrent(0);
        viewerRef.current.goTo(0);
      } else setCurrent(-1);
    }, 250);
    return () => clearTimeout(t);
  }, [query, caseSensitive, content, mode]);

  const go = (delta) => {
    if (!matchCount) return;
    const next = (current + delta + matchCount) % matchCount;
    setCurrent(next);
    viewerRef.current?.goTo(next);
  };

  const onSearchKey = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      go(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') setQuery('');
  };

  const onContainerKey = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  };

  const handleCopy = async () => {
    try {
      await copyText(content);
      toast.success(isJson && mode === 'json' ? 'Đã sao chép JSON.' : 'Đã sao chép nội dung.');
    } catch {
      toast.error('Không sao chép được. Hãy chọn nội dung và nhấn Ctrl+C.');
    }
  };

  const handleDownload = () => {
    const ext = isJson ? 'json' : 'txt';
    downloadText(content, filenameFromUrl(request.url, ext), isJson ? 'application/json' : 'text/plain');
  };

  return (
    <section className="card result-card">
      <div className="result-summary">
        <div className="result-status">
          <span className="method-badge">GET</span>
          <HttpStatusBadge status={response.status} />
          <span className="muted">{response.statusText}</span>
        </div>
        <div className="result-metrics">
          <span title="Thời gian GET (không gồm đăng nhập)">⏱ {formatDuration(response.durationMs)}</span>
          <span title="Dung lượng nhận được">⬇ {formatBytes(response.sizeBytes)}</span>
          <span className="badge badge-info">{KIND_LABEL[response.kind] || response.kind}</span>
          {onReload && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onReload} disabled={reloading} title="Gọi lại API với cùng cấu hình">
              {reloading ? 'Đang tải...' : '↻ Tải lại'}
            </button>
          )}
          {onClear && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClear} title="Xóa dữ liệu đang hiển thị">
              Xóa kết quả
            </button>
          )}
        </div>
      </div>

      <div className="info-grid">
        <InfoItem label="Site">
          {request.site.name}
          {request.site.custom && <span className="muted small"> (token tự nhập)</span>}
        </InfoItem>
        <InfoItem label="Phương thức">GET · {request.mode === 'api' ? 'Đọc dữ liệu API' : 'Đọc file báo cáo'}</InfoItem>
        <InfoItem label="Tổng thời gian">
          {formatDuration(response.totalDurationMs)}{' '}
          {response.loginDurationMs !== null && response.loginDurationMs !== undefined && (
            <span className="muted">(đăng nhập {formatDuration(response.loginDurationMs)})</span>
          )}
        </InfoItem>
        <InfoItem label="URL đầy đủ" wide>
          <code className="url-code">{request.url}</code>
          {request.redirectedTo && (
            <div className="muted small">
              Đã chuyển hướng tới: <code>{request.redirectedTo}</code>
            </div>
          )}
        </InfoItem>
        <InfoItem label="Content-Type">{response.contentType || '—'}</InfoItem>
        <InfoItem label="Dung lượng sau giải nén">{formatBytes(response.decodedSize)}</InfoItem>
        <InfoItem label="Xử lý">
          {response.steps?.length ? response.steps.join(' · ') : 'Không cần giải nén'}
          {result.retriedAfter401 && <div className="muted small">Đã đăng nhập lại và thử lại sau 401.</div>}
        </InfoItem>
      </div>

      {response.hint && <div className={`alert ${response.status >= 500 ? 'alert-error' : 'alert-warning'}`}>{response.hint}</div>}
      {response.processingError && <div className="alert alert-error">{response.processingError.message}</div>}
      {response.parseError && <div className="alert alert-warning">{response.parseError}. Hiển thị dạng Raw Text.</div>}
      {response.notes?.map((n) => (
        <div key={n} className="alert alert-info">
          {n}
        </div>
      ))}

      {hasBody ? (
        <div className="viewer" onKeyDown={onContainerKey}>
          <div className="viewer-toolbar">
            <div className="segmented">
              <button type="button" className={mode === 'json' ? 'active' : ''} disabled={!isJson} onClick={() => setMode('json')}>
                JSON
              </button>
              <button type="button" className={mode === 'raw' ? 'active' : ''} onClick={() => setMode('raw')}>
                Raw Text
              </button>
              <button type="button" className={mode === 'tree' ? 'active' : ''} disabled={!isJson} onClick={() => setMode('tree')}>
                Cây JSON & tra cứu key
              </button>
            </div>

            <div className="search-box" hidden={mode === 'tree'}>
              <input
                ref={searchRef}
                type="search"
                placeholder="Tìm trong nội dung (Ctrl+F)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onSearchKey}
                aria-label="Tìm kiếm trong phản hồi"
              />
              <span className="search-count">{query ? (matchCount ? `${current + 1}/${matchCount}` : '0/0') : ''}</span>
              <button type="button" className="icon-btn" onClick={() => go(-1)} disabled={!matchCount} title="Kết quả trước (Shift+Enter)">
                ↑
              </button>
              <button type="button" className="icon-btn" onClick={() => go(1)} disabled={!matchCount} title="Kết quả tiếp theo (Enter)">
                ↓
              </button>
              <label className="case-toggle" title="Phân biệt hoa thường">
                <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} />
                Aa
              </label>
            </div>

            <div className="toolbar-actions">
              {mode === 'json' && (
                <>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => viewerRef.current?.foldAll()}>
                    Thu gọn
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => viewerRef.current?.unfoldAll()}>
                    Mở rộng
                  </button>
                </>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopy}>
                {isJson ? 'Copy JSON' : 'Copy'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={handleDownload}>
                {isJson ? 'Download JSON' : 'Download'}
              </button>
            </div>
          </div>
          {mode === 'tree' ? (
            <div className="viewer-explorer">
              <JsonExplorer text={response.raw ?? response.body} />
            </div>
          ) : (
            <div className="viewer-body">
              <CodeViewer
                key={`${mode}-${request.url}-${response.durationMs}`}
                ref={viewerRef}
                value={content}
                language={mode === 'json' ? 'json' : 'text'}
                wrap={mode === 'raw'}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="empty-state">
          {response.message || (response.processingError ? 'Không thể hiển thị nội dung phản hồi.' : 'Không có nội dung để hiển thị.')}
        </div>
      )}
    </section>
  );
}
