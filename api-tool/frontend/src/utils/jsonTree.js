/**
 * Thư viện dựng cây JSON phục vụ tra cứu key:
 *  - Tự parse JSON (không dùng JSON.parse) để GIỮ NGUYÊN thứ tự thuộc tính
 *    (JSON.parse đưa các key dạng số "1","2" lên đầu) và giữ nguyên số lớn.
 *  - Đường dẫn cụ thể (n.ds[0].maHoatChat), tổng quát (n.ds[].maHoatChat), rút gọn (n.ds.maHoatChat).
 *  - Tìm key đệ quy, gom theo đường dẫn tổng quát, liệt kê đủ mọi vị trí.
 *
 * Node: { t: 'o', e: [[key, node], ...] } | { t: 'a', i: [node, ...] }
 *     | { t: 's', v } | { t: 'n', v: '<chuỗi số gốc>' } | { t: 'b', v } | { t: 'z' }
 */

export class JsonParseError extends Error {}

export function parseOrderedJson(text) {
  let i = 0;
  const n = text.length;
  if (text.charCodeAt(0) === 0xfeff) i = 1;

  const ws = () => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i++;
      else break;
    }
  };
  const fail = (msg) => {
    throw new JsonParseError(`${msg} (vị trí ${i})`);
  };

  const parseString = () => {
    const start = ++i;
    let hasEscape = false;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 34) break;
      if (c === 92) {
        hasEscape = true;
        i += 2;
      } else i++;
    }
    if (i >= n) fail('Chuỗi chưa đóng');
    const raw = text.slice(start, i);
    i++;
    return hasEscape ? JSON.parse(`"${raw}"`) : raw;
  };

  const parseValue = () => {
    ws();
    const ch = text[i];
    if (ch === '{') {
      i++;
      const e = [];
      ws();
      if (text[i] === '}') {
        i++;
        return { t: 'o', e };
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail('Thiếu tên key');
        const key = parseString();
        ws();
        if (text[i] !== ':') fail('Thiếu dấu ":"');
        i++;
        e.push([key, parseValue()]);
        ws();
        if (text[i] === ',') i++;
        else if (text[i] === '}') {
          i++;
          return { t: 'o', e };
        } else fail('Thiếu dấu "," hoặc "}"');
      }
    }
    if (ch === '[') {
      i++;
      const items = [];
      ws();
      if (text[i] === ']') {
        i++;
        return { t: 'a', i: items };
      }
      for (;;) {
        items.push(parseValue());
        ws();
        if (text[i] === ',') i++;
        else if (text[i] === ']') {
          i++;
          return { t: 'a', i: items };
        } else fail('Thiếu dấu "," hoặc "]"');
      }
    }
    if (ch === '"') return { t: 's', v: parseString() };
    if (text.startsWith('true', i)) {
      i += 4;
      return { t: 'b', v: true };
    }
    if (text.startsWith('false', i)) {
      i += 5;
      return { t: 'b', v: false };
    }
    if (text.startsWith('null', i)) {
      i += 4;
      return { t: 'z' };
    }
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 64));
    if (!m) fail('Giá trị không hợp lệ');
    i += m[0].length;
    return { t: 'n', v: m[0] };
  };

  const root = parseValue();
  ws();
  if (i < n) fail('Dữ liệu thừa sau JSON');
  return root;
}

// ---------- Đường dẫn ----------

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function keySegment(key, first) {
  if (IDENT.test(key)) return first ? key : `.${key}`;
  return `[${JSON.stringify(key)}]`;
}

/** segments: mảng key (string) và chỉ số mảng (number). */
export function concretePath(segments) {
  return segments.map((s, idx) => (typeof s === 'number' ? `[${s}]` : keySegment(s, idx === 0))).join('');
}

export function generalPath(segments) {
  return segments.map((s, idx) => (typeof s === 'number' ? '[]' : keySegment(s, idx === 0))).join('');
}

/** Dạng rút gọn không có chỉ số mảng, vd. n.ds.maHoatChat. */
export function shortPath(segments) {
  const keys = segments.filter((s) => typeof s !== 'number');
  return keys.map((s, idx) => keySegment(s, idx === 0)).join('');
}

export const inArray = (segments) => segments.some((s) => typeof s === 'number');

/** ID ổn định của node trong cây (dùng cho trạng thái mở/đóng). */
export function nodeId(segments) {
  return segments.map((s) => (typeof s === 'number' ? `#${s}` : `.${s.replace(/[\\.#]/g, (c) => `\\${c}`)}`)).join('');
}

// ---------- Kiểu & giá trị ----------

export const TYPE_LABEL = { o: 'Object', a: 'Array', s: 'String', n: 'Number', b: 'Boolean', z: 'Null' };

export function previewValue(node, max = 200) {
  switch (node.t) {
    case 'o':
      return `{${node.e.length} key}`;
    case 'a':
      return `[${node.i.length} phần tử]`;
    case 's':
      return node.v.length > max ? `${node.v.slice(0, max)}…` : node.v;
    case 'n':
      return node.v;
    case 'b':
      return String(node.v);
    default:
      return 'null';
  }
}

export function getNode(root, segments) {
  let node = root;
  for (const s of segments) {
    if (!node) return null;
    if (typeof s === 'number') node = node.t === 'a' ? node.i[s] : null;
    else node = node.t === 'o' ? node.e.find(([k]) => k === s)?.[1] : null;
  }
  return node;
}

// ---------- Tìm kiếm ----------

const stripMarks = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/**
 * Duyệt đệ quy toàn bộ cây (theo đúng thứ tự xuất hiện), tìm key khớp từ khóa.
 * Trả về các nhóm theo đường dẫn tổng quát; mỗi nhóm giữ danh sách vị trí cụ thể.
 */
export function searchKeys(root, query, { exact = false, maxOccurrencesPerGroup = 500 } = {}) {
  const q = stripMarks(query.trim());
  const groups = new Map();
  let total = 0;
  if (!q) return { groups: [], total };

  const stack = [{ node: root, segments: [] }];
  while (stack.length) {
    const { node, segments } = stack.pop();
    if (node.t === 'o') {
      for (let k = node.e.length - 1; k >= 0; k--) {
        const [key, child] = node.e[k];
        stack.push({ node: child, segments: [...segments, key] });
      }
    } else if (node.t === 'a') {
      for (let k = node.i.length - 1; k >= 0; k--) stack.push({ node: node.i[k], segments: [...segments, k] });
    }
    const last = segments[segments.length - 1];
    if (typeof last !== 'string') continue;
    const name = stripMarks(last);
    if (exact ? name !== q : !name.includes(q)) continue;

    total++;
    const gp = generalPath(segments);
    let g = groups.get(gp);
    if (!g) {
      g = { key: last, generalPath: gp, shortPath: shortPath(segments), types: new Set(), sample: null, count: 0, occurrences: [] };
      groups.set(gp, g);
    }
    g.count++;
    g.types.add(TYPE_LABEL[node.t]);
    if (g.sample === null && node.t !== 'z') g.sample = { segments, node };
    if (g.occurrences.length < maxOccurrencesPerGroup) g.occurrences.push(segments);
  }
  const list = [...groups.values()].map((g) => ({
    ...g,
    types: [...g.types],
    sample: g.sample ?? { segments: g.occurrences[0], node: getNode(root, g.occurrences[0]) },
  }));
  return { groups: list, total };
}

// ---------- Tìm theo Value ----------

export const VALUE_MATCH = Object.freeze({ AUTO: 'auto', EXACT: 'exact', CONTAINS: 'contains' });
export const VALUE_TYPES = Object.freeze({ ALL: 'all', STRING: 's', NUMBER: 'n', BOOLEAN: 'b', NULL: 'z' });

const NUMBER_LITERAL = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

function numbersEqual(raw, q) {
  if (raw === q) return true;
  // So sánh theo giá trị (vd. 40.5370 = 40.537) khi không vượt độ chính xác của Number.
  if (raw.replace(/[-.eE+]/g, '').length > 15 || q.replace(/[-.eE+]/g, '').length > 15) return false;
  return Number(raw) === Number(q);
}

/** Key gần nhất chứa giá trị (phần tử mảng trực tiếp: tên mảng + chỉ số). */
export function owningKey(segments) {
  for (let k = segments.length - 1; k >= 0; k--) {
    if (typeof segments[k] === 'string') {
      const tail = segments.slice(k + 1).map((s) => `[${s}]`).join('');
      return tail ? `${segments[k]}${tail}` : segments[k];
    }
  }
  return segments.length ? segments.map((s) => `[${s}]`).join('') : '(gốc)';
}

/**
 * Tìm theo Value trên toàn bộ cây (đệ quy object/array nhiều cấp), giữ thứ tự xuất hiện,
 * KHÔNG gộp các kết quả trùng giá trị.
 *
 * Quy tắc mặc định (match = auto):
 *  - String: chứa chuỗi tìm kiếm, không phân biệt hoa/thường.
 *  - Number: khớp chính xác khi từ khóa là số.
 *  - Boolean/Null: chỉ khớp khi từ khóa là đúng `true`/`false`/`null` — không nhầm với chuỗi "true".
 * Không tự chuyển kiểu: từ khóa `true` chỉ khớp Boolean (trừ khi chọn lọc kiểu String).
 */
export function searchValues(root, query, { match = VALUE_MATCH.AUTO, caseSensitive = false, type = VALUE_TYPES.ALL, maxResults = 5000 } = {}) {
  const q = query.trim();
  const results = [];
  let total = 0;
  if (!q) return { results, total, truncated: false };

  const literal = q === 'true' || q === 'false' ? 'b' : q === 'null' ? 'z' : NUMBER_LITERAL.test(q) ? 'n' : 's';
  const norm = (s) => (caseSensitive ? s : s.toLowerCase());
  const qNorm = norm(q);
  const allowType = (t) => {
    if (type !== VALUE_TYPES.ALL) return t === type;
    // Từ khóa true/false/null chỉ tìm đúng kiểu đó; từ khóa số tìm Number và String; còn lại chỉ String.
    if (literal === 'b' || literal === 'z') return t === literal;
    if (literal === 'n') return t === 'n' || t === 's';
    return t === 's';
  };

  const matches = (node) => {
    if (!allowType(node.t)) return false;
    switch (node.t) {
      case 's':
        return match === VALUE_MATCH.EXACT ? norm(node.v) === qNorm : norm(node.v).includes(qNorm);
      case 'n':
        if (match === VALUE_MATCH.CONTAINS) return node.v.includes(q);
        return literal === 'n' && numbersEqual(node.v, q);
      case 'b':
        return String(node.v) === q;
      case 'z':
        return q === 'null';
      default:
        return false;
    }
  };

  const stack = [{ node: root, segments: [] }];
  while (stack.length) {
    const { node, segments } = stack.pop();
    if (node.t === 'o') {
      for (let k = node.e.length - 1; k >= 0; k--) stack.push({ node: node.e[k][1], segments: [...segments, node.e[k][0]] });
      continue;
    }
    if (node.t === 'a') {
      for (let k = node.i.length - 1; k >= 0; k--) stack.push({ node: node.i[k], segments: [...segments, k] });
      continue;
    }
    if (!matches(node)) continue;
    total++;
    if (results.length < maxResults) {
      results.push({
        order: total,
        segments,
        node,
        key: owningKey(segments),
        concretePath: concretePath(segments),
        generalPath: generalPath(segments),
        type: TYPE_LABEL[node.t],
      });
    }
  }
  return { results, total, truncated: total > results.length };
}

/** Giá trị dạng chuỗi để sao chép (string không kèm dấu nháy). */
export function valueText(node) {
  return node.t === 's' ? node.v : node.t === 'n' ? node.v : node.t === 'b' ? String(node.v) : node.t === 'z' ? 'null' : stringifyNode(node);
}

/** Số lần một tên key xuất hiện trong toàn bộ JSON. */
export function countKeyOccurrences(root, keyName) {
  let count = 0;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node.t === 'o') {
      for (const [k, child] of node.e) {
        if (k === keyName) count++;
        stack.push(child);
      }
    } else if (node.t === 'a') {
      for (const child of node.i) stack.push(child);
    }
  }
  return count;
}

/** Chuyển cây về chuỗi JSON (giữ thứ tự & số gốc) — dùng để sao chép giá trị object/array. */
export function stringifyNode(node, indent = 2, level = 0) {
  const pad = ' '.repeat(indent * (level + 1));
  const end = ' '.repeat(indent * level);
  switch (node.t) {
    case 'o':
      return node.e.length
        ? `{\n${node.e.map(([k, v]) => `${pad}${JSON.stringify(k)}: ${stringifyNode(v, indent, level + 1)}`).join(',\n')}\n${end}}`
        : '{}';
    case 'a':
      return node.i.length ? `[\n${node.i.map((v) => `${pad}${stringifyNode(v, indent, level + 1)}`).join(',\n')}\n${end}]` : '[]';
    case 's':
      return JSON.stringify(node.v);
    case 'n':
      return node.v;
    case 'b':
      return String(node.v);
    default:
      return 'null';
  }
}
