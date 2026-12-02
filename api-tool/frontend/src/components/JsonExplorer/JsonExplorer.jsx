import { useCallback, useEffect, useMemo, useState } from 'react';
import { copyText } from '../../utils/format.js';
import {
  concretePath,
  generalPath,
  nodeId,
  parseOrderedJson,
  previewValue,
  searchKeys,
  searchValues,
  VALUE_MATCH,
  VALUE_TYPES,
  valueText,
} from '../../utils/jsonTree.js';
import { useToast } from '../Toast.jsx';
import JsonTree, { CHUNK } from './JsonTree.jsx';
import KeyDetails from './KeyDetails.jsx';

const MAX_GROUPS_SHOWN = 300;
const VALUE_PAGE = 200;
const OCCURRENCES_PAGE = 50;

/**
 * Khu vực tra cứu key: bên trái tìm kiếm + cây JSON, bên phải thông tin key đang chọn.
 * JSON được parse một lần từ dữ liệu đã tải; mọi tra cứu chạy trên bộ nhớ (không gọi lại API).
 */
export default function JsonExplorer({ text }) {
  const parsed = useMemo(() => {
    try {
      return { root: parseOrderedJson(text), error: null };
    } catch (err) {
      return { root: null, error: err.message };
    }
  }, [text]);
  const root = parsed.root;

  const [expanded, setExpanded] = useState(() => new Set(['']));
  const [visible, setVisible] = useState(() => new Map());
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [searchBy, setSearchBy] = useState('key');
  const [exact, setExact] = useState(false);
  const [valueMatch, setValueMatch] = useState(VALUE_MATCH.AUTO);
  const [valueType, setValueType] = useState(VALUE_TYPES.ALL);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [valueLimit, setValueLimit] = useState(VALUE_PAGE);
  const [openGroups, setOpenGroups] = useState(() => new Map());

  useEffect(() => {
    setExpanded(new Set(['']));
    setVisible(new Map());
    setSelected(null);
    setOpenGroups(new Map());
  }, [root]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 250);
    return () => clearTimeout(t);
  }, [query]);

  const results = useMemo(
    () => (root && searchBy === 'key' && debounced.trim() ? searchKeys(root, debounced, { exact }) : null),
    [root, debounced, exact, searchBy],
  );
  const valueResults = useMemo(
    () =>
      root && searchBy === 'value' && debounced.trim()
        ? searchValues(root, debounced, { match: valueMatch, caseSensitive, type: valueType })
        : null,
    [root, debounced, searchBy, valueMatch, caseSensitive, valueType],
  );

  useEffect(() => setValueLimit(VALUE_PAGE), [valueResults]);

  /** Chọn một vị trí: mở toàn bộ node cha và đảm bảo phần tử mảng nằm trong phần đang hiển thị. */
  const reveal = useCallback((segments) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      for (let k = 0; k < segments.length; k++) next.add(nodeId(segments.slice(0, k)));
      return next;
    });
    setVisible((prev) => {
      const next = new Map(prev);
      for (let k = 0; k < segments.length; k++) {
        const s = segments[k];
        const parentId = nodeId(segments.slice(0, k));
        const index = typeof s === 'number' ? s : null;
        if (index !== null && index >= (next.get(parentId) ?? CHUNK)) next.set(parentId, Math.ceil((index + 1) / CHUNK) * CHUNK);
      }
      return next;
    });
    setSelected(segments);
  }, []);

  // Phần tử key trong object lớn (>100 key) cũng cần mở rộng phần hiển thị.
  useEffect(() => {
    if (!selected || !root) return;
    let node = root;
    const updates = [];
    selected.forEach((s, k) => {
      if (typeof s === 'string' && node?.t === 'o') {
        const idx = node.e.findIndex(([key]) => key === s);
        if (idx >= CHUNK) updates.push([nodeId(selected.slice(0, k)), Math.ceil((idx + 1) / CHUNK) * CHUNK]);
        node = node.e[idx]?.[1];
      } else if (typeof s === 'number' && node?.t === 'a') node = node.i[s];
    });
    if (updates.length) {
      setVisible((prev) => {
        const next = new Map(prev);
        for (const [id, n] of updates) if ((next.get(id) ?? CHUNK) < n) next.set(id, n);
        return next;
      });
    }
  }, [selected, root]);

  const state = useMemo(
    () => ({
      expanded,
      visible,
      selectedId: selected ? nodeId(selected) : null,
      toggle: (id) =>
        setExpanded((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        }),
      select: (segments) => setSelected(segments),
      showMore: (id, n) => setVisible((prev) => new Map(prev).set(id, n)),
    }),
    [expanded, visible, selected],
  );

  const expandLevel1 = () => {
    const next = new Set(['']);
    if (root?.t === 'o') root.e.forEach(([k, v]) => (v.t === 'o' || v.t === 'a') && next.add(nodeId([k])));
    if (root?.t === 'a') root.i.slice(0, CHUNK).forEach((v, k) => (v.t === 'o' || v.t === 'a') && next.add(nodeId([k])));
    setExpanded(next);
  };

  const selectedGeneralCount = useMemo(() => {
    if (!selected || !results) return undefined;
    const gp = generalPath(selected);
    return results.groups.find((g) => g.generalPath === gp)?.count;
  }, [selected, results]);

  if (parsed.error) return <div className="alert alert-warning">Không dựng được cây JSON: {parsed.error}</div>;

  return (
    <div className="explorer">
      <div className="explorer-left">
        <form
          className="explorer-search"
          onSubmit={(e) => {
            e.preventDefault();
            setDebounced(query);
          }}
        >
          <select value={searchBy} onChange={(e) => setSearchBy(e.target.value)} aria-label="Loại tìm kiếm">
            <option value="key">Tìm theo Key</option>
            <option value="value">Tìm theo Value</option>
          </select>
          <input
            type="search"
            placeholder={
              searchBy === 'key'
                ? 'Tên key (vd. maHoatChat) — không phân biệt hoa thường, có dấu/không dấu'
                : 'Giá trị (vd. 40.537, Thuốc, true, null)'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Từ khóa tìm kiếm"
          />
          <button type="submit" className="btn btn-primary btn-sm">
            Tìm kiếm
          </button>
        </form>
        <div className="explorer-options small">
          {searchBy === 'key' ? (
            <label className="checkbox">
              <input type="checkbox" checked={exact} onChange={(e) => setExact(e.target.checked)} /> Khớp chính xác
            </label>
          ) : (
            <>
              <label>
                So khớp{' '}
                <select value={valueMatch} onChange={(e) => setValueMatch(e.target.value)}>
                  <option value={VALUE_MATCH.AUTO}>Mặc định (chuỗi: chứa · số/boolean/null: chính xác)</option>
                  <option value={VALUE_MATCH.EXACT}>Chính xác</option>
                  <option value={VALUE_MATCH.CONTAINS}>Chứa</option>
                </select>
              </label>
              <label>
                Kiểu{' '}
                <select value={valueType} onChange={(e) => setValueType(e.target.value)}>
                  <option value={VALUE_TYPES.ALL}>Theo từ khóa</option>
                  <option value={VALUE_TYPES.STRING}>String</option>
                  <option value={VALUE_TYPES.NUMBER}>Number</option>
                  <option value={VALUE_TYPES.BOOLEAN}>Boolean</option>
                  <option value={VALUE_TYPES.NULL}>Null</option>
                </select>
              </label>
              <label className="checkbox">
                <input type="checkbox" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} /> Phân biệt hoa/thường
              </label>
            </>
          )}
        </div>

        {valueResults && (
          <ValueResults
            data={valueResults}
            limit={valueLimit}
            onMore={() => setValueLimit((n) => n + VALUE_PAGE)}
            selected={selected}
            onSelect={reveal}
          />
        )}

        {results && (
          <div className="key-results">
            <div className="key-results-head muted small">
              {results.total
                ? `Tìm thấy ${results.total.toLocaleString('vi-VN')} vị trí, ${results.groups.length} đường dẫn khác nhau.`
                : 'Không tìm thấy key phù hợp.'}
            </div>
            {results.groups.length > 0 && (
              <div className="key-results-table">
                <table className="table table-compact">
                  <thead>
                    <tr>
                      <th>Key</th>
                      <th>Đường dẫn</th>
                      <th>Kiểu</th>
                      <th>Giá trị mẫu</th>
                      <th>Số lần</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.groups.slice(0, MAX_GROUPS_SHOWN).map((g) => {
                      const shown = openGroups.get(g.generalPath);
                      const isSel = selected && generalPath(selected) === g.generalPath;
                      return (
                        <GroupRows
                          key={g.generalPath}
                          group={g}
                          shown={shown}
                          isSelected={isSel}
                          selected={selected}
                          onSelect={reveal}
                          onToggle={() =>
                            setOpenGroups((prev) => {
                              const next = new Map(prev);
                              if (next.has(g.generalPath)) next.delete(g.generalPath);
                              else next.set(g.generalPath, OCCURRENCES_PAGE);
                              return next;
                            })
                          }
                          onMore={() => setOpenGroups((prev) => new Map(prev).set(g.generalPath, (shown ?? 0) + OCCURRENCES_PAGE))}
                        />
                      );
                    })}
                  </tbody>
                </table>
                {results.groups.length > MAX_GROUPS_SHOWN && (
                  <div className="muted small">Chỉ hiển thị {MAX_GROUPS_SHOWN} đường dẫn đầu tiên — hãy nhập từ khóa cụ thể hơn.</div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="tree-toolbar">
          <span className="muted small">Cây JSON</span>
          <button type="button" className="btn btn-ghost btn-xs" onClick={expandLevel1}>
            Mở cấp 1
          </button>
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setExpanded(new Set(['']))}>
            Thu gọn tất cả
          </button>
        </div>
        <div className="tree-scroll">{root && <JsonTree root={root} state={state} />}</div>
      </div>

      <div className="explorer-right">
        <KeyDetails root={root} segments={selected} generalCount={selectedGeneralCount} />
      </div>
    </div>
  );
}

/** Kết quả tìm theo Value: mỗi vị trí một dòng, theo thứ tự xuất hiện, không gộp giá trị trùng. */
function ValueResults({ data, limit, onMore, selected, onSelect }) {
  const toast = useToast();
  const selectedPath = selected ? concretePath(selected) : null;
  const copy = async (e, text, label) => {
    e.stopPropagation();
    try {
      await copyText(text);
      toast.success(`Đã sao chép ${label}.`);
    } catch {
      toast.error('Không sao chép được.');
    }
  };

  return (
    <div className="key-results">
      <div className="key-results-head muted small">
        {data.total ? `Tìm thấy ${data.total.toLocaleString('vi-VN')} kết quả (theo thứ tự xuất hiện trong JSON).` : 'Không tìm thấy giá trị phù hợp.'}
        {data.truncated && ` Chỉ lưu ${data.results.length.toLocaleString('vi-VN')} kết quả đầu tiên — hãy thu hẹp từ khóa.`}
      </div>
      {data.results.length > 0 && (
        <div className="key-results-table">
          <table className="table table-compact">
            <thead>
              <tr>
                <th>#</th>
                <th>Value</th>
                <th>Key</th>
                <th>Đường dẫn cụ thể</th>
                <th>Đường dẫn tổng quát</th>
                <th>Kiểu</th>
                <th>Sao chép</th>
              </tr>
            </thead>
            <tbody>
              {data.results.slice(0, limit).map((r) => (
                <tr key={r.concretePath} className={`key-row${selectedPath === r.concretePath ? ' selected' : ''}`} onClick={() => onSelect(r.segments)}>
                  <td className="muted">{r.order}</td>
                  <td className="key-sample strong">{previewValue(r.node, 60)}</td>
                  <td>{r.key}</td>
                  <td>
                    <code>{r.concretePath}</code>
                  </td>
                  <td>
                    <code>{r.generalPath !== r.concretePath ? r.generalPath : '—'}</code>
                  </td>
                  <td className="small">{r.type}</td>
                  <td className="copy-cell">
                    <button type="button" className="btn btn-ghost btn-xs" title="Sao chép Value" onClick={(e) => copy(e, valueText(r.node), 'Value')}>
                      Value
                    </button>
                    <button type="button" className="btn btn-ghost btn-xs" title="Sao chép tên Key" onClick={(e) => copy(e, r.key, 'tên Key')}>
                      Key
                    </button>
                    <button type="button" className="btn btn-ghost btn-xs" title="Sao chép đường dẫn cụ thể" onClick={(e) => copy(e, r.concretePath, 'đường dẫn cụ thể')}>
                      Cụ thể
                    </button>
                    <button type="button" className="btn btn-ghost btn-xs" title="Sao chép đường dẫn tổng quát" onClick={(e) => copy(e, r.generalPath, 'đường dẫn tổng quát')}>
                      Tổng quát
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.results.length > limit && (
            <button type="button" className="btn-link small" onClick={onMore}>
              Xem thêm ({(data.results.length - limit).toLocaleString('vi-VN')} kết quả)
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function GroupRows({ group, shown, isSelected, selected, onSelect, onToggle, onMore }) {
  const multi = group.count > 1;
  const selectedConcrete = selected ? concretePath(selected) : null;
  return (
    <>
      <tr className={`key-row${isSelected ? ' selected' : ''}`} onClick={() => onSelect(group.sample.segments)}>
        <td className="strong">{group.key}</td>
        <td>
          <code>{group.generalPath}</code>
        </td>
        <td className="small">{group.types.join(' / ')}</td>
        <td className="small key-sample">{previewValue(group.sample.node, 60)}</td>
        <td>
          {multi ? (
            <button
              type="button"
              className="btn-link"
              onClick={(e) => {
                e.stopPropagation();
                onToggle();
              }}
            >
              {group.count.toLocaleString('vi-VN')} {shown ? '▾' : '▸'}
            </button>
          ) : (
            1
          )}
        </td>
      </tr>
      {shown &&
        group.occurrences.slice(0, shown).map((segs) => {
          const p = concretePath(segs);
          return (
            <tr key={p} className={`occ-row${selectedConcrete === p ? ' selected' : ''}`} onClick={() => onSelect(segs)}>
              <td />
              <td colSpan={4}>
                <code>{p}</code>
              </td>
            </tr>
          );
        })}
      {shown && (shown < group.occurrences.length || group.occurrences.length < group.count) && (
        <tr className="occ-row">
          <td />
          <td colSpan={4} className="small">
            {shown < group.occurrences.length ? (
              <button type="button" className="btn-link" onClick={onMore}>
                Xem thêm vị trí
              </button>
            ) : (
              <span className="muted">Chỉ liệt kê {group.occurrences.length} vị trí đầu tiên trong tổng {group.count}.</span>
            )}
          </td>
        </tr>
      )}
    </>
  );
}
