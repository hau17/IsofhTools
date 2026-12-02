import { useMemo } from 'react';
import {
  concretePath,
  countKeyOccurrences,
  generalPath,
  getNode,
  inArray,
  owningKey,
  previewValue,
  shortPath,
  stringifyNode,
  TYPE_LABEL,
} from '../../utils/jsonTree.js';
import { copyText } from '../../utils/format.js';
import { useToast } from '../Toast.jsx';

function CopyRow({ label, value, onCopy, hint }) {
  return (
    <div className="kd-row">
      <div className="kd-label">{label}</div>
      <div className="kd-path">
        <code>{value || '(gốc)'}</code>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => onCopy(value, label)} disabled={!value}>
          Sao chép
        </button>
      </div>
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}

/** Thông tin key đang chọn: đường dẫn cụ thể/tổng quát/rút gọn, các cấp cha, kiểu, giá trị, số lần xuất hiện. */
export default function KeyDetails({ root, segments, generalCount }) {
  const toast = useToast();
  const node = useMemo(() => (segments ? getNode(root, segments) : null), [root, segments]);
  const keyName = segments ? [...segments].reverse().find((s) => typeof s === 'string') : null;
  const isKey = segments && typeof segments[segments.length - 1] === 'string';
  const keyCount = useMemo(() => (isKey ? countKeyOccurrences(root, keyName) : null), [root, keyName, isKey]);

  if (!segments || !node) {
    return (
      <div className="kd-empty muted">
        Chọn một key trong cây JSON hoặc trong kết quả tìm kiếm để xem đường dẫn đầy đủ.
      </div>
    );
  }

  const copy = async (text, label) => {
    try {
      await copyText(text);
      toast.success(`Đã sao chép ${label.toLowerCase()}.`);
    } catch {
      toast.error('Không sao chép được.');
    }
  };

  const concrete = concretePath(segments);
  const general = generalPath(segments);
  const short = shortPath(segments);
  const array = inArray(segments);
  const isContainer = node.t === 'o' || node.t === 'a';

  return (
    <div className="kd">
      <div className="kd-title">
        <span className="kd-key">{isKey ? keyName : owningKey(segments)}</span>
        <span className="badge badge-info">{TYPE_LABEL[node.t]}</span>
        {isKey && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => copy(keyName, 'Tên key')}>
            Sao chép tên key
          </button>
        )}
      </div>

      {array ? (
        <>
          <CopyRow label="Đường dẫn tổng quát" value={general} onCopy={copy} hint="Dùng trong mẫu báo cáo có nhiều bản ghi." />
          <CopyRow label="Đường dẫn cụ thể" value={concrete} onCopy={copy} />
        </>
      ) : (
        <CopyRow label="Đường dẫn đầy đủ" value={concrete} onCopy={copy} />
      )}
      {array && short !== general && <CopyRow label="Đường dẫn rút gọn (không chỉ số)" value={short} onCopy={copy} />}

      <div className="kd-row">
        <div className="kd-label">Các cấp cha (theo thứ tự)</div>
        {segments.length ? (
          <ol className="kd-parents">
            {segments.map((s, idx) =>
              typeof s === 'number' ? null : (
                <li key={idx}>
                  <code>{s}</code>
                  {typeof segments[idx + 1] === 'number' && <span className="muted small"> — mảng, phần tử [{segments[idx + 1]}]</span>}
                </li>
              ),
            )}
          </ol>
        ) : (
          <span className="muted">(gốc)</span>
        )}
      </div>

      <div className="kd-grid">
        <div>
          <div className="kd-label">Kiểu dữ liệu</div>
          <div>{TYPE_LABEL[node.t]}</div>
        </div>
        {isKey && (
          <div>
            <div className="kd-label">Số lần key "{keyName}" xuất hiện</div>
            <div>{keyCount}</div>
          </div>
        )}
        {array && generalCount !== undefined && (
          <div>
            <div className="kd-label">Số vị trí cùng đường dẫn tổng quát</div>
            <div>{generalCount}</div>
          </div>
        )}
      </div>

      <div className="kd-row">
        <div className="kd-label">Giá trị {isContainer ? '' : 'mẫu'}</div>
        <pre className="kd-value">{isContainer ? previewValue(node) : node.t === 's' ? `"${previewValue(node, 2000)}"` : previewValue(node)}</pre>
        <button type="button" className="btn btn-ghost btn-xs" onClick={() => copy(node.t === 's' ? node.v : stringifyNode(node), 'Giá trị')}>
          Sao chép giá trị
        </button>
      </div>
    </div>
  );
}
