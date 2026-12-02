import { useCallback, useImperativeHandle, useMemo, useRef } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { json } from '@codemirror/lang-json';
import { foldAll, foldedRanges, unfoldAll, unfoldEffect } from '@codemirror/language';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';

const MAX_MATCHES = 10000;

const setMatchesEffect = StateEffect.define();
const matchMark = Decoration.mark({ class: 'cm-find-match' });
const currentMark = Decoration.mark({ class: 'cm-find-current' });

const matchField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setMatchesEffect)) {
        const { ranges, current } = e.value;
        next = Decoration.set(
          ranges.map((r, i) => (i === current ? currentMark : matchMark).range(r.from, r.to)),
          true,
        );
      }
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const viewerTheme = EditorView.theme({
  '&': { fontSize: '13px', height: '100%' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.55' },
  '.cm-gutters': { backgroundColor: 'var(--code-gutter)', borderRight: '1px solid var(--border)' },
  '.cm-find-match': { backgroundColor: 'rgba(250, 204, 21, 0.35)', borderRadius: '2px' },
  '.cm-find-current': { backgroundColor: 'rgba(249, 115, 22, 0.75)', color: '#fff', borderRadius: '2px' },
  '.cm-foldPlaceholder': { backgroundColor: '#e0e7ff', border: 'none', color: '#3730a3', padding: '0 6px' },
});

const BASIC_SETUP = {
  lineNumbers: true,
  foldGutter: true,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  highlightSelectionMatches: false,
  searchKeymap: false,
  autocompletion: false,
  closeBrackets: false,
  bracketMatching: true,
  indentOnInput: false,
};

/**
 * Trình xem code chỉ đọc (CodeMirror 6): syntax highlighting JSON, thu gọn/mở rộng
 * object/array, tìm kiếm có đánh dấu và điều hướng kết quả. Hiển thị mượt với file lớn.
 *
 * ref: { search(query, caseSensitive) → count, goTo(index), foldAll(), unfoldAll() }
 */
export default function CodeViewer({ value, language = 'json', wrap = false, ref }) {
  const viewRef = useRef(null);
  const matchesRef = useRef([]);
  const lowerCache = useRef({ src: null, lower: null });

  const extensions = useMemo(() => {
    const ext = [matchField, viewerTheme, EditorView.contentAttributes.of({ 'aria-label': 'Nội dung phản hồi' })];
    if (language === 'json') ext.push(json());
    if (wrap) ext.push(EditorView.lineWrapping);
    return ext;
  }, [language, wrap]);

  const dispatchMatches = useCallback((current, extraEffects = [], selection) => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [...extraEffects, setMatchesEffect.of({ ranges: matchesRef.current, current })],
      ...(selection ? { selection } : {}),
    });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      search(query, caseSensitive = false) {
        const view = viewRef.current;
        matchesRef.current = [];
        if (!view || !query) {
          dispatchMatches(-1);
          return 0;
        }
        let haystack = view.state.doc.toString();
        let needle = query;
        if (!caseSensitive) {
          if (lowerCache.current.src !== haystack) lowerCache.current = { src: haystack, lower: haystack.toLowerCase() };
          haystack = lowerCache.current.lower;
          needle = query.toLowerCase();
        }
        const found = [];
        let idx = haystack.indexOf(needle);
        while (idx !== -1 && found.length < MAX_MATCHES) {
          found.push({ from: idx, to: idx + needle.length });
          idx = haystack.indexOf(needle, idx + needle.length);
        }
        matchesRef.current = found;
        dispatchMatches(-1);
        return found.length;
      },
      goTo(index) {
        const view = viewRef.current;
        const m = matchesRef.current[index];
        if (!view || !m) return;
        // Mở các node đang thu gọn chứa kết quả.
        const unfold = [];
        foldedRanges(view.state).between(m.from, m.to, (from, to) => {
          unfold.push(unfoldEffect.of({ from, to }));
        });
        dispatchMatches(index, [...unfold, EditorView.scrollIntoView(m.from, { y: 'center' })], {
          anchor: m.from,
          head: m.to,
        });
      },
      foldAll() {
        if (viewRef.current) foldAll(viewRef.current);
      },
      unfoldAll() {
        if (viewRef.current) unfoldAll(viewRef.current);
      },
    }),
    [dispatchMatches],
  );

  return (
    <CodeMirror
      value={value}
      height="100%"
      className="code-viewer"
      readOnly
      basicSetup={BASIC_SETUP}
      extensions={extensions}
      onCreateEditor={(view) => {
        viewRef.current = view;
      }}
    />
  );
}
