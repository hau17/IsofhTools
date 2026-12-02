import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { config } from '../../config/index.js';
import { AppError } from '../../utils/AppError.js';
import { formatJsonText } from './json-format.js';

const gunzip = promisify(zlib.gunzip);
const inflate = promisify(zlib.inflate);
const inflateRaw = promisify(zlib.inflateRaw);
const brotli = promisify(zlib.brotliDecompress);

const MAX_GZIP_LAYERS = 3;
const MAX_RAW_COPY_CHARS = 5 * 1024 * 1024;

export const isGzip = (buf) => buf.length >= 3 && buf[0] === 0x1f && buf[1] === 0x8b && buf[2] === 0x08;

function headerValue(headers, name) {
  const v = headers?.[name] ?? headers?.[name.toLowerCase()];
  return Array.isArray(v) ? v.join(', ') : v ? String(v) : '';
}

function zlibError(err, what) {
  if (err?.code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) {
    return new AppError(
      413,
      'DECOMPRESSED_TOO_LARGE',
      `Dữ liệu sau giải nén vượt quá giới hạn ${Math.round(config.getApi.maxDecompressedBytes / 1024 / 1024)} MB.`,
    );
  }
  return new AppError(422, 'GZIP_CORRUPTED', `Dữ liệu ${what} bị lỗi hoặc không đầy đủ, không thể giải nén.`);
}

async function decompress(fn, buffer, what) {
  try {
    return await fn(buffer, { maxOutputLength: config.getApi.maxDecompressedBytes });
  } catch (err) {
    throw zlibError(err, what);
  }
}

/** Nhận diện dữ liệu nhị phân (không phải text) qua ký tự NUL trong 8 KB đầu. */
function looksBinary(buf) {
  const len = Math.min(buf.length, 8192);
  for (let i = 0; i < len; i++) if (buf[i] === 0) return true;
  return false;
}

/**
 * Xử lý phản hồi thô:
 *  1. Giải mã Content-Encoding (gzip/deflate/br) — chỉ khi dữ liệu thực sự còn nén
 *     (kiểm tra chữ ký), tránh giải nén hai lần nếu proxy/ client đã giải nén trước đó.
 *  2. Nếu nội dung vẫn mang chữ ký gzip (file .gz) → giải nén tiếp (tối đa 3 lớp).
 *  3. Giải mã UTF-8, thử parse JSON. Thành công → JSON đã format; không → text.
 * Không giả định file .gz luôn chứa JSON.
 */
export async function processResponseBody(rawBuffer, headers = {}) {
  let buf = Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer || []);
  const contentType = headerValue(headers, 'content-type');
  const contentEncoding = headerValue(headers, 'content-encoding').toLowerCase();
  const steps = [];
  const notes = [];

  // 1. Content-Encoding (áp dụng theo thứ tự ngược với lúc nén).
  const encodings = contentEncoding
    .split(',')
    .map((e) => e.trim())
    .filter((e) => e && e !== 'identity')
    .reverse();
  for (const enc of encodings) {
    if (enc === 'gzip' || enc === 'x-gzip') {
      if (isGzip(buf)) {
        buf = await decompress(gunzip, buf, 'gzip (Content-Encoding)');
        steps.push('Content-Encoding: gzip → đã giải nén');
      } else {
        notes.push('Header Content-Encoding là gzip nhưng dữ liệu không còn nén (đã được giải nén trước) — bỏ qua.');
      }
    } else if (enc === 'deflate') {
      try {
        buf = await inflate(buf, { maxOutputLength: config.getApi.maxDecompressedBytes });
      } catch (err) {
        if (err?.code === 'ERR_BUFFER_TOO_LARGE') throw zlibError(err);
        buf = await decompress(inflateRaw, buf, 'deflate');
      }
      steps.push('Content-Encoding: deflate → đã giải nén');
    } else if (enc === 'br') {
      buf = await decompress(brotli, buf, 'brotli');
      steps.push('Content-Encoding: br → đã giải nén');
    } else {
      throw new AppError(415, 'UNSUPPORTED_ENCODING', `Không hỗ trợ Content-Encoding "${enc}".`);
    }
  }

  // 2. File gzip (vd. .gz) — kiểm tra theo chữ ký dữ liệu, không dựa vào đuôi file.
  let layers = 0;
  while (isGzip(buf) && layers < MAX_GZIP_LAYERS) {
    buf = await decompress(gunzip, buf, 'file gzip');
    layers++;
    steps.push(`File gzip (lớp ${layers}) → đã giải nén`);
  }
  if (!isGzip(buf) && layers === 0 && /gzip/i.test(contentType)) {
    notes.push('Content-Type báo gzip nhưng dữ liệu không có chữ ký gzip.');
  }

  const decodedSize = buf.length;
  const base = { contentType, contentEncoding, steps, notes, decodedSize };

  if (decodedSize === 0) {
    return { ...base, kind: 'empty', body: '', message: 'Phản hồi rỗng (không có nội dung).' };
  }
  if (looksBinary(buf)) {
    return {
      ...base,
      kind: 'binary',
      body: '',
      message: `Nội dung là dữ liệu nhị phân${contentType ? ` (${contentType})` : ''}, không hỗ trợ hiển thị.`,
    };
  }

  let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const trimmed = text.trimStart();
  const declaredJson = /json/i.test(contentType);
  if (declaredJson || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      JSON.parse(text);
      return {
        ...base,
        kind: 'json',
        body: formatJsonText(text),
        // Bản gốc cho chế độ Raw Text; bỏ qua khi quá lớn để không gửi dữ liệu gấp đôi.
        raw: text.length <= MAX_RAW_COPY_CHARS ? text : null,
      };
    } catch (err) {
      return {
        ...base,
        kind: 'text',
        body: text,
        parseError: `Nội dung không phải JSON hợp lệ: ${err.message}`,
      };
    }
  }
  return { ...base, kind: 'text', body: text };
}
