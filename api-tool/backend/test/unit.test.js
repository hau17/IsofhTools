import './helpers/env.js';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { describe, test } from 'node:test';

const { formatJsonText } = await import('../src/modules/get-api/json-format.js');
const { processResponseBody } = await import('../src/modules/get-api/response.processor.js');
const { buildSiteRequestUrl, normalizeBaseUrl, isIpAllowed } = await import('../src/utils/urlSafety.js');
const { encryptSecret, decryptSecret, md5Hex } = await import('../src/services/crypto.service.js');
const { httpProbe, tcpProbe } = await import('../src/modules/vpn/strategies.js');

describe('json-format', () => {
  test('format giống JSON.stringify(_, null, 2) với dữ liệu thông thường', () => {
    const samples = ['{"a":1,"b":[1,2,{"c":"x,y:z"}],"d":{},"e":[],"f":null,"g":true}', '[]', '"s"', '{"k":"a\\"b\\\\"}'];
    for (const s of samples) assert.equal(formatJsonText(s), JSON.stringify(JSON.parse(s), null, 2));
  });
  test('giữ nguyên số lớn và khoảng trắng trong chuỗi', () => {
    const out = formatJsonText('{ "id" : 12345678901234567890 , "s":"a  b" }');
    assert.ok(out.includes('12345678901234567890'));
    assert.ok(out.includes('"a  b"'));
  });
});

describe('response.processor', () => {
  const json = '{"x":1}';
  test('JSON thường', async () => {
    const r = await processResponseBody(Buffer.from(json), { 'content-type': 'application/json' });
    assert.equal(r.kind, 'json');
  });
  test('Header Content-Encoding gzip nhưng dữ liệu đã giải nén → không giải nén lần 2', async () => {
    const r = await processResponseBody(Buffer.from(json), { 'content-encoding': 'gzip' });
    assert.equal(r.kind, 'json');
    assert.equal(r.notes.length, 1);
  });
  test('deflate và brotli', async () => {
    assert.equal((await processResponseBody(zlib.deflateSync(json), { 'content-encoding': 'deflate' })).kind, 'json');
    assert.equal((await processResponseBody(zlib.brotliCompressSync(json), { 'content-encoding': 'br' })).kind, 'json');
  });
  test('gzip bomb vượt giới hạn giải nén', async () => {
    const bomb = zlib.gzipSync(Buffer.alloc(5_000_000, 0x61));
    await assert.rejects(processResponseBody(bomb, {}), (e) => e.code === 'DECOMPRESSED_TOO_LARGE');
  });
  test('dữ liệu nhị phân', async () => {
    const r = await processResponseBody(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]), { 'content-type': 'application/zip' });
    assert.equal(r.kind, 'binary');
  });
  test('UTF-8 BOM', async () => {
    const r = await processResponseBody(Buffer.from(`\uFEFF${json}`), {});
    assert.equal(r.kind, 'json');
  });
});

describe('urlSafety', () => {
  const site = { base_url: 'http://10.0.2.44:2301', get_path_prefix: '/api/his/v1/files' };
  test('ghép URL tương đối', () => {
    assert.equal(
      buildSiteRequestUrl(site, 'dl-bao-cao/2026-12-01/b91f1fcd-c239-4ab2-9bb4-8ea6c890bd8c.gz'),
      'http://10.0.2.44:2301/api/his/v1/files/dl-bao-cao/2026-12-01/b91f1fcd-c239-4ab2-9bb4-8ea6c890bd8c.gz',
    );
    assert.equal(buildSiteRequestUrl(site, '/a b/c.json?x=1'), 'http://10.0.2.44:2301/api/his/v1/files/a%20b/c.json?x=1');
  });
  test('chặn URL nguy hiểm', () => {
    for (const bad of ['http://x', '//x', 'a/../../b', 'a/%2e%2e/b', 'a%2fb', 'a\u0000b', 'C:\\x', 'mailto:a@b']) {
      assert.throws(() => buildSiteRequestUrl(site, bad), undefined, bad);
    }
  });
  test('chặn Base URL tới link-local/metadata, chấp nhận IP nội bộ', () => {
    assert.throws(() => normalizeBaseUrl('http://169.254.169.254/'));
    assert.throws(() => normalizeBaseUrl('http://user:pw@10.0.0.1'));
    assert.throws(() => normalizeBaseUrl('ftp://10.0.0.1'));
    assert.equal(normalizeBaseUrl('http://10.0.2.44:2301/'), 'http://10.0.2.44:2301');
    assert.equal(isIpAllowed('0.0.0.0'), false);
    assert.equal(isIpAllowed('10.0.2.44'), true);
  });
});

describe('crypto', () => {
  test('AES-GCM mã hóa/giải mã, mỗi lần mã hóa khác nhau', () => {
    const a = encryptSecret('Mật khẩu#1');
    assert.notEqual(a, encryptSecret('Mật khẩu#1'));
    assert.equal(decryptSecret(a), 'Mật khẩu#1');
    const parts = a.split(':');
    const data = Buffer.from(parts[3], 'base64');
    data[0] ^= 0xff;
    parts[3] = data.toString('base64');
    assert.throws(() => decryptSecret(parts.join(':')));
  });
  test('MD5 giống CryptoJS.MD5(raw).toString()', () => {
    assert.equal(md5Hex('123456'), 'e10adc3949ba59abbe56e057f20f883e');
  });
});

describe('vpn strategies', () => {
  test('cổng đóng → không truy cập được', async () => {
    assert.equal((await tcpProbe('127.0.0.1', 1, 800)).reachable, false);
    assert.equal((await httpProbe('http://127.0.0.1:1/', 800)).reachable, false);
  });
});
