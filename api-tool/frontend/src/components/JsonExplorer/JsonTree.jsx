import { memo, useEffect, useRef } from 'react';
import { nodeId, previewValue } from '../../utils/jsonTree.js';

export const CHUNK = 100;

function childEntries(node) {
  return node.t === 'o' ? node.e : node.i.map((child, idx) => [idx, child]);
}

const TreeNode = memo(function TreeNode({ label, node, segments, depth, state }) {
  const { expanded, visible, selectedId, toggle, select, showMore } = state;
  const id = nodeId(segments);
  const isContainer = node.t === 'o' || node.t === 'a';
  const isOpen = isContainer && expanded.has(id);
  const isSelected = selectedId === id;
  const rowRef = useRef(null);

  useEffect(() => {
    if (isSelected) rowRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [isSelected]);

  const entries = isOpen ? childEntries(node) : [];
  const limit = visible.get(id) ?? CHUNK;

  return (
    <>
      <div
        ref={rowRef}
        className={`jt-row${isSelected ? ' selected' : ''}`}
        style={{ paddingLeft: 8 + depth * 16 }}
        onClick={() => select(segments)}
        role="treeitem"
        aria-expanded={isContainer ? isOpen : undefined}
        aria-selected={isSelected}
      >
        <span
          className={`jt-toggle${isContainer ? '' : ' empty'}`}
          onClick={(e) => {
            e.stopPropagation();
            if (isContainer) toggle(id);
          }}
        >
          {isContainer ? (isOpen ? '▾' : '▸') : ''}
        </span>
        {label !== null && <span className={typeof label === 'number' ? 'jt-index' : 'jt-key'}>{typeof label === 'number' ? `[${label}]` : label}</span>}
        {label !== null && <span className="jt-colon">:</span>}
        <span className={`jt-value jt-${node.t}`}>{node.t === 's' ? `"${previewValue(node, 120)}"` : previewValue(node)}</span>
      </div>
      {isOpen &&
        entries.slice(0, limit).map(([k, child]) => (
          <TreeNode key={typeof k === 'number' ? `#${k}` : `.${k}`} label={k} node={child} segments={[...segments, k]} depth={depth + 1} state={state} />
        ))}
      {isOpen && entries.length > limit && (
        <div className="jt-more" style={{ paddingLeft: 24 + (depth + 1) * 16 }}>
          <button type="button" className="btn-link" onClick={() => showMore(id, limit + CHUNK)}>
            Hiện thêm {Math.min(CHUNK, entries.length - limit)} / còn {entries.length - limit}
          </button>
        </div>
      )}
    </>
  );
});

/** Cây JSON: chỉ render các node đang mở rộng; danh sách con lớn được hiển thị theo từng phần 100. */
export default function JsonTree({ root, state }) {
  return (
    <div className="jt" role="tree">
      <TreeNode label={null} node={root} segments={[]} depth={0} state={state} />
    </div>
  );
}
