/**
 * Format chuỗi JSON (đã được kiểm tra hợp lệ bằng JSON.parse) mà không parse lại thành object.
 * Nhờ vậy giữ nguyên chính xác số lớn (ID > 2^53), thứ tự khóa và nội dung chuỗi.
 */
export function formatJsonText(text, indent = 2) {
  const out = [];
  const pads = [''];
  const pad = (level) => {
    while (pads.length <= level) pads.push(' '.repeat(pads.length * indent));
    return `\n${pads[level]}`;
  };
  const isWs = (c) => c === 32 || c === 9 || c === 10 || c === 13;

  let level = 0;
  const n = text.length;
  let i = 0;
  while (i < n) {
    const code = text.charCodeAt(i);
    if (isWs(code)) {
      i++;
      continue;
    }
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < n) {
        const c = text.charCodeAt(j);
        if (c === 92) j += 2; // dấu "\" — bỏ qua ký tự được escape
        else if (c === 34) break;
        else j++;
      }
      out.push(text.slice(i, j + 1));
      i = j + 1;
      continue;
    }
    if (ch === '{' || ch === '[') {
      const close = ch === '{' ? '}' : ']';
      let j = i + 1;
      while (j < n && isWs(text.charCodeAt(j))) j++;
      if (text[j] === close) {
        out.push(ch + close);
        i = j + 1;
        continue;
      }
      level++;
      out.push(ch + pad(level));
      i++;
      continue;
    }
    if (ch === '}' || ch === ']') {
      level--;
      out.push(pad(level) + ch);
      i++;
      continue;
    }
    if (ch === ',') {
      out.push(`,${pad(level)}`);
      i++;
      continue;
    }
    if (ch === ':') {
      out.push(': ');
      i++;
      continue;
    }
    // Số, true, false, null
    let j = i + 1;
    while (j < n) {
      const c = text[j];
      if (c === ',' || c === '}' || c === ']' || c === ':' || isWs(text.charCodeAt(j))) break;
      j++;
    }
    out.push(text.slice(i, j));
    i = j;
  }
  return out.join('');
}
