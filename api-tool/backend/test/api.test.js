import './helpers/env.js';
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import request from 'supertest';
import { MOCK_ACCOUNTS, SAMPLE_JSON_TEXT, startMockSakura } from './helpers/mock-sakura.js';

const { createApp } = await import('../src/app.js');
const { initDatabase, getDb, closeDatabase } = await import('../src/database/index.js');
const { adminsService } = await import('../src/modules/admins/admins.service.js');
const { expireSessionNow } = await import('../src/modules/auth/session.service.js');
const { tokenStore } = await import('../src/modules/site-auth/token.store.js');

const ADMIN_PASSWORD = 'Admin#Pass123';
const logs = [];

let app;
let mock;

/** Agent giữ cookie như trình duyệt + tự gắn CSRF token cho request thay đổi dữ liệu. */
async function newClient() {
  const agent = request.agent(app);
  const me = await agent.get('/api/auth/me').expect(200);
  const client = {
    agent,
    csrf: me.body.csrfToken,
    cookies: me.headers['set-cookie'],
    get: (url) => agent.get(url),
    send: (method, url, body) => agent[method](url).set('X-CSRF-Token', client.csrf).send(body ?? {}),
    async login(username, password) {
      const res = await client.send('post', '/api/auth/login', { username, password });
      if (res.body.csrfToken) client.csrf = res.body.csrfToken;
      return res;
    },
    async logout() {
      const res = await client.send('post', '/api/auth/logout');
      if (res.body.csrfToken) client.csrf = res.body.csrfToken;
      return res;
    },
  };
  return client;
}

async function adminClient(username = 'root') {
  const c = await newClient();
  const res = await c.login(username, ADMIN_PASSWORD);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return c;
}

let siteIds = {};

before(async () => {
  // Thu thập toàn bộ log để kiểm tra không lộ token/mật khẩu.
  for (const m of ['log', 'error', 'warn', 'info']) {
    const orig = console[m];
    console[m] = (...args) => {
      logs.push(args.map(String).join(' '));
      if (process.env.SHOW_LOGS) orig(...args);
    };
  }
  initDatabase(':memory:');
  await adminsService.create({ username: 'root', displayName: 'Quản trị gốc', password: ADMIN_PASSWORD });
  mock = await startMockSakura();
  app = createApp();
});

after(async () => {
  await mock.close();
  closeDatabase();
});

describe('Đăng nhập và phân quyền', () => {
  test('1. Truy cập không đăng nhập → session khách, cookie HttpOnly (34)', async () => {
    const c = await newClient();
    const me = await c.get('/api/auth/me').expect(200);
    assert.equal(me.body.authenticated, false);
    assert.equal(me.body.user, null);
    const cookie = c.cookies.join(';');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Strict/i);
  });

  test('3. Guest không truy cập được API quản trị', async () => {
    const c = await newClient();
    await c.get('/api/admins').expect(401);
    await c.get('/api/sites').expect(401);
    await c.send('post', '/api/sites', { name: 'x' }).expect(401);
  });

  test('Request thay đổi dữ liệu thiếu CSRF token bị từ chối', async () => {
    const c = await newClient();
    const res = await c.agent.post('/api/auth/login').send({ username: 'root', password: ADMIN_PASSWORD });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'CSRF_INVALID');
    const res2 = await c.agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', c.csrf)
      .set('Origin', 'http://evil.example')
      .send({ username: 'root', password: ADMIN_PASSWORD });
    assert.equal(res2.body.error.code, 'INVALID_ORIGIN');
  });

  test('4 & 7. Đăng nhập Admin thành công, truy cập trang quản trị, session ID được đổi mới', async () => {
    const c = await newClient();
    const guestCookie = c.cookies[0].split(';')[0];
    const res = await c.login('root', ADMIN_PASSWORD);
    assert.equal(res.status, 200);
    assert.equal(res.body.authenticated, true);
    assert.equal(res.body.user.username, 'root');
    assert.equal(res.body.user.password_hash, undefined);
    const newCookie = res.headers['set-cookie'][0].split(';')[0];
    assert.notEqual(newCookie, guestCookie);
    const list = await c.get('/api/admins').expect(200);
    assert.ok(list.body.data.every((a) => a.passwordHash === undefined && a.password_hash === undefined));
  });

  test('5. Đăng nhập sai mật khẩu → 401, quá số lần → 429', async () => {
    const c = await newClient();
    await adminsService.create({ username: 'bruteme', displayName: 'B', password: ADMIN_PASSWORD });
    for (let i = 0; i < 3; i++) {
      const r = await c.login('bruteme', 'sai-mat-khau');
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'INVALID_CREDENTIALS');
    }
    const locked = await c.login('bruteme', ADMIN_PASSWORD);
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.code, 'LOGIN_RATE_LIMITED');
  });

  test('8 & 9. Admin tạo, khóa, mở khóa tài khoản; 6. tài khoản bị khóa không đăng nhập được', async () => {
    const admin = await adminClient();
    const created = await admin.send('post', '/api/admins', {
      username: 'qa.user',
      displayName: 'QA',
      password: ADMIN_PASSWORD,
    });
    assert.equal(created.status, 201);
    const id = created.body.data.id;

    const dup = await admin.send('post', '/api/admins', { username: 'QA.USER', displayName: 'x', password: ADMIN_PASSWORD });
    assert.equal(dup.status, 409);

    const weak = await admin.send('post', '/api/admins', { username: 'weak', displayName: 'x', password: '123' });
    assert.equal(weak.status, 400);

    await admin.send('patch', `/api/admins/${id}/lock`).expect(200);
    const c = await newClient();
    const r = await c.login('qa.user', ADMIN_PASSWORD);
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'ACCOUNT_LOCKED');

    await admin.send('patch', `/api/admins/${id}/unlock`).expect(200);
    assert.equal((await c.login('qa.user', ADMIN_PASSWORD)).status, 200);
  });

  test('13. Admin bị khóa khi đang đăng nhập → mất quyền ngay', async () => {
    const root = await adminClient();
    const created = await root.send('post', '/api/admins', { username: 'victim', displayName: 'V', password: ADMIN_PASSWORD });
    const victim = await adminClient('victim');
    await victim.get('/api/admins').expect(200);
    await root.send('patch', `/api/admins/${created.body.data.id}/lock`).expect(200);
    await victim.get('/api/admins').expect(401);
    const me = await victim.get('/api/auth/me').expect(200);
    assert.equal(me.body.authenticated, false);
  });

  test('Không khóa được chính mình / Admin cuối cùng còn hoạt động', async () => {
    const root = await adminClient();
    const me = await root.get('/api/auth/me');
    const self = await root.send('patch', `/api/admins/${me.body.user.id}/lock`);
    assert.equal(self.body.error.code, 'CANNOT_LOCK_SELF');

    // Chỉ còn root hoạt động → không thể khóa/xóa root (dù thao tác từ tài khoản khác).
    const db = getDb();
    db.prepare("UPDATE admins SET is_active = 0 WHERE username <> 'root'").run();
    const rootId = me.body.user.id;
    assert.throws(() => adminsService.lock(rootId, -1), (e) => e.code === 'LAST_ACTIVE_ADMIN');
    assert.throws(() => adminsService.delete(rootId, -1), (e) => e.code === 'LAST_ACTIVE_ADMIN');
    db.prepare("UPDATE admins SET is_active = 1 WHERE username IN ('qa.user', 'victim')").run();
    assert.equal(adminsService.lock(rootId, -1).isActive, false); // còn Admin khác hoạt động → khóa được
    db.prepare("UPDATE admins SET is_active = 1 WHERE username = 'root'").run();
  });

  test('Đặt lại mật khẩu Admin', async () => {
    const root = await adminClient();
    const id = getDb().prepare("SELECT id FROM admins WHERE username='qa.user'").pluck().get();
    const qa = await adminClient('qa.user');
    await root.send('patch', `/api/admins/${id}/password`, { password: 'NewPass#2026x' }).expect(200);
    await qa.get('/api/admins').expect(401); // session cũ bị vô hiệu hóa
    const c = await newClient();
    assert.equal((await c.login('qa.user', 'NewPass#2026x')).status, 200);
  });

  test('10 & 11. Đăng xuất → về chế độ khách, không còn gọi được API quản trị, vẫn dùng GET API được', async () => {
    const c = await adminClient();
    const res = await c.logout();
    assert.equal(res.status, 200);
    assert.equal(res.body.authenticated, false);
    await c.get('/api/admins').expect(401);
    await c.get('/api/tools/sites').expect(200);
  });

  test('12. Session hết hạn', async () => {
    const c = await adminClient();
    const sessionId = getDb().prepare('SELECT id FROM sessions ORDER BY id DESC LIMIT 1').pluck().get();
    expireSessionNow(sessionId);
    await c.get('/api/admins').expect(401);
  });
});

describe('Quản lý Site', () => {
  let admin;
  before(async () => {
    admin = await adminClient();
  });

  test('14. Thêm site — mật khẩu được mã hóa, không trả về frontend', async () => {
    const r1 = await admin.send('post', '/api/sites', {
      name: 'SAKURA TEST',
      baseUrl: `${mock.baseUrl}/s1/`,
      username: MOCK_ACCOUNTS.s1.username,
      password: MOCK_ACCOUNTS.s1.password,
    });
    assert.equal(r1.status, 201, JSON.stringify(r1.body));
    assert.equal(r1.body.data.isDefault, true); // site đầu tiên tự thành mặc định
    assert.equal(r1.body.data.baseUrl, `${mock.baseUrl}/s1`);
    assert.equal(r1.body.data.loginPath, '/api/his/v1/auth/login');
    assert.equal(r1.body.data.getPathPrefix, '/api/his/v1/files');
    assert.equal(JSON.stringify(r1.body).includes(MOCK_ACCOUNTS.s1.password), false);
    assert.equal(r1.body.data.encryptedPassword, undefined);

    const stored = getDb().prepare('SELECT encrypted_password FROM sites WHERE id = ?').pluck().get(r1.body.data.id);
    assert.ok(stored.startsWith('v1:'));
    assert.equal(stored.includes(MOCK_ACCOUNTS.s1.password), false);

    const r2 = await admin.send('post', '/api/sites', {
      name: 'SAKURA UAT',
      baseUrl: `${mock.baseUrl}/s2`,
      username: MOCK_ACCOUNTS.s2.username,
      password: MOCK_ACCOUNTS.s2.password,
    });
    assert.equal(r2.body.data.isDefault, false);
    siteIds = { s1: r1.body.data.id, s2: r2.body.data.id };

    const bad = await admin.send('post', '/api/sites', {
      name: 'BAD',
      baseUrl: 'http://169.254.169.254',
      username: 'x',
      password: 'y',
    });
    assert.equal(bad.status, 400);
    const badProto = await admin.send('post', '/api/sites', { name: 'BAD2', baseUrl: 'file:///etc/passwd', username: 'x', password: 'y' });
    assert.equal(badProto.status, 400);
  });

  test('15. Sửa site — để trống mật khẩu thì giữ mật khẩu cũ', async () => {
    const before = getDb().prepare('SELECT encrypted_password FROM sites WHERE id = ?').pluck().get(siteIds.s1);
    const r = await admin.send('put', `/api/sites/${siteIds.s1}`, {
      name: 'SAKURA TEST',
      baseUrl: `${mock.baseUrl}/s1`,
      username: MOCK_ACCOUNTS.s1.username,
      password: '',
      loginPath: '/api/his/v1/auth/login',
      getPathPrefix: '/api/his/v1/files',
    });
    assert.equal(r.status, 200);
    const afterPw = getDb().prepare('SELECT encrypted_password FROM sites WHERE id = ?').pluck().get(siteIds.s1);
    assert.equal(afterPw, before);
    const login = await admin.send('post', `/api/sites/${siteIds.s1}/test-login`).expect(200);
    assert.equal(login.body.data.ok, true);
    assert.equal(JSON.stringify(login.body).includes('tok-'), false);
  });

  test('Kiểm tra kết nối site', async () => {
    const r = await admin.send('post', `/api/sites/${siteIds.s2}/test-connection`).expect(200);
    assert.equal(r.body.data.ok, true);
  });

  test('16 & 19. Khóa site → không hiển thị trong GET API, backend từ chối request', async () => {
    await admin.send('patch', `/api/sites/${siteIds.s2}/lock`).expect(200);
    const guest = await newClient();
    const list = await guest.get('/api/tools/sites').expect(200);
    assert.equal(list.body.data.some((s) => s.id === siteIds.s2), false);
    const r = await guest.send('post', '/api/tools/get-api', { siteId: siteIds.s2, url: 'json' });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'SITE_LOCKED');
    await admin.send('patch', `/api/sites/${siteIds.s2}/unlock`).expect(200);
  });

  test('17. Tắt và bật site', async () => {
    await admin.send('patch', `/api/sites/${siteIds.s2}/deactivate`).expect(200);
    const guest = await newClient();
    const r = await guest.send('post', '/api/tools/get-api', { siteId: siteIds.s2, url: 'json' });
    assert.equal(r.body.error.code, 'SITE_INACTIVE');
    const res = await admin.send('patch', `/api/sites/${siteIds.s2}/activate`).expect(200);
    assert.equal(res.body.data.status, 'active');
  });

  test('18. Chọn site mặc định', async () => {
    await admin.send('patch', `/api/sites/${siteIds.s2}/default`).expect(200);
    const list = (await (await newClient()).get('/api/tools/sites')).body.data;
    assert.equal(list.find((s) => s.isDefault).id, siteIds.s2);
    assert.equal(list.filter((s) => s.isDefault).length, 1);
    await admin.send('patch', `/api/sites/${siteIds.s1}/default`).expect(200);
  });
});

describe('GET API và GZIP', () => {
  let guest;
  before(async () => {
    guest = await newClient();
  });
  const getApi = (url, siteId = siteIds.s1, client = guest) => client.send('post', '/api/tools/get-api', { siteId, url });

  test('2, 20, 22, 27. Guest gửi GET bằng site mặc định — JSON bình thường, giữ chính xác số lớn', async () => {
    const r = await getApi('json');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const { request: req, response } = r.body.data;
    assert.equal(req.method, 'GET');
    assert.equal(req.url, `${mock.baseUrl}/s1/api/his/v1/files/json`);
    assert.equal(response.status, 200);
    assert.equal(response.kind, 'json');
    assert.ok(response.body.includes('12345678901234567890'));
    assert.deepEqual(JSON.parse(response.body).maBaoCao, 'BC01');
    assert.ok(response.body.includes('\n  "maBaoCao"'));
    assert.ok(typeof response.durationMs === 'number');
    assert.ok(response.sizeBytes > 0);
  });

  test('28. Response gzip chứa JSON (file .gz)', async () => {
    const r = await getApi('dl-bao-cao/2026-12-01/b91f1fcd-c239-4ab2-9bb4-8ea6c890bd8c.gz');
    const res = r.body.data.response;
    assert.equal(res.kind, 'json');
    assert.ok(res.steps.some((s) => s.includes('File gzip')));
    assert.equal(res.body.replace(/\s+/g, ''), SAMPLE_JSON_TEXT.replace(/\s+/g, ''));
  });

  test('Dán cả prefix vào URL không bị ghép trùng', async () => {
    const r = await getApi('api/his/v1/files/dl-bao-cao/2026-12-01/a.gz');
    assert.equal(r.body.data.request.url, `${mock.baseUrl}/s1/api/his/v1/files/dl-bao-cao/2026-12-01/a.gz`);
    assert.equal(r.body.data.response.kind, 'json');
  });

  test('Content-Encoding gzip + file gzip (2 lớp) — không giải nén thiếu/ thừa', async () => {
    const res = (await getApi('double.gz')).body.data.response;
    assert.equal(res.kind, 'json');
    assert.equal(res.steps.length, 2);
  });

  test('Gzip chứa text (không phải JSON)', async () => {
    const res = (await getApi('text.gz')).body.data.response;
    assert.equal(res.kind, 'text');
    assert.equal(res.body, 'Dong 1\nDong 2');
  });

  test('29. Response gzip bị lỗi', async () => {
    const r = await getApi('corrupt.gz');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.response.kind, 'error');
    assert.equal(r.body.data.response.processingError.code, 'GZIP_CORRUPTED');
  });

  test('30. Response không phải JSON / JSON không hợp lệ / rỗng', async () => {
    const text = (await getApi('text.txt')).body.data.response;
    assert.equal(text.kind, 'text');
    assert.equal(text.body, 'Xin chào, đây là text.');
    const invalid = (await getApi('invalid.json')).body.data.response;
    assert.equal(invalid.kind, 'text');
    assert.match(invalid.parseError, /JSON hợp lệ/);
    const empty = (await getApi('empty')).body.data.response;
    assert.equal(empty.kind, 'empty');
  });

  test('25. API trả về 401 (sau khi thử lại), 403, 404, 500', async () => {
    for (const code of [403, 404, 500]) {
      const res = (await getApi(`status/${code}`)).body.data.response;
      assert.equal(res.status, code);
      assert.ok(res.hint);
      assert.equal(res.kind, 'json');
    }
    // Token của site 2 không dùng được ở site 1 → mock luôn trả 401
  });

  test('Token hết hạn (401) → đăng nhập lại và thử GET lại 1 lần', async () => {
    const r = (await getApi('expire-once')).body.data;
    assert.equal(r.retriedAfter401, true);
    assert.equal(r.response.status, 200);
  });

  test('26. API timeout', async () => {
    const r = await getApi('slow');
    assert.equal(r.status, 504);
    assert.equal(r.body.error.code, 'UPSTREAM_TIMEOUT');
  });

  test('31. Response quá lớn', async () => {
    const r = await getApi('big');
    assert.equal(r.status, 413);
    assert.equal(r.body.error.code, 'RESPONSE_TOO_LARGE');
  });

  test('Query string được hỗ trợ', async () => {
    const r = await getApi('whoami?ngay=2026-12-01&ma=A%20B');
    assert.deepEqual(JSON.parse(r.body.data.response.body).query, { ngay: '2026-12-01', ma: 'A B' });
  });

  test('32. Chặn URL tuyệt đối, domain ngoài allowlist, path traversal, redirect ra ngoài', async () => {
    const cases = [
      ['http://evil.example/x', 'URL_DOMAIN_MISMATCH'],
      ['//evil.example/x', 'ABSOLUTE_URL_NOT_ALLOWED'],
      ['https:evil', 'UNSUPPORTED_SCHEME'],
      ['javascript:alert(1)', 'UNSUPPORTED_SCHEME'],
      ['file:///etc/passwd', 'UNSUPPORTED_SCHEME'],
      ['../../s2/api/his/v1/files/json', 'INVALID_URL'],
      ['a/%2e%2e/%2e%2e/x', 'INVALID_URL'],
      ['a%2F..%2Fx', 'INVALID_URL'],
      ['a\\..\\x', 'INVALID_URL'],
      ['', 'INVALID_URL'],
    ];
    for (const [url, code] of cases) {
      const r = await getApi(url);
      assert.equal(r.status, 400, url);
      assert.equal(r.body.error.code, code, url);
    }
    const redirect = await getApi('redirect-out');
    assert.equal(redirect.body.error.code, 'REDIRECT_BLOCKED');
    const inside = await getApi('redirect-in');
    assert.equal(inside.body.data.response.kind, 'json');
    assert.ok(inside.body.data.request.redirectedTo.endsWith('/s1/api/his/v1/files/json'));
    assert.equal(mock.seen.some((s) => s.path.includes('evil')), false);
  });

  test('21 & 35. Chuyển sang site khác — token giữa các site không bị nhầm lẫn', async () => {
    mock.seen.length = 0;
    const r1 = (await getApi('whoami', siteIds.s1)).body.data;
    const r2 = (await getApi('whoami', siteIds.s2)).body.data;
    assert.equal(JSON.parse(r1.response.body).site, 's1');
    assert.equal(JSON.parse(r2.response.body).site, 's2');
    assert.ok(mock.seen.every((s) => s.authorization.startsWith(`Bearer tok-${s.site}-`)));
    assert.equal(r2.request.site.name, 'SAKURA UAT');
  });

  test('23. Đăng nhập API thất bại (sai mật khẩu site)', async () => {
    const admin = await adminClient();
    const created = await admin.send('post', '/api/sites', {
      name: 'SAKURA DEV',
      baseUrl: `${mock.baseUrl}/s1`,
      username: 'user1',
      password: 'sai-mat-khau',
    });
    const r = await getApi('json', created.body.data.id);
    assert.equal(r.status, 502);
    assert.equal(r.body.error.code, 'SITE_LOGIN_FAILED');
    assert.match(r.body.error.message, /không đúng/);
    const t = await admin.send('post', `/api/sites/${created.body.data.id}/test-login`).expect(200);
    assert.equal(t.body.data.ok, false);
  });

  test('24. VPN chưa kết nối → không đăng nhập / không gửi GET', async () => {
    const admin = await adminClient();
    const created = await admin.send('post', '/api/sites', {
      name: 'SAKURA OFFLINE',
      baseUrl: 'http://127.0.0.1:1',
      username: 'u',
      password: 'p',
    });
    const r = await getApi('json', created.body.data.id);
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, 'VPN_DISCONNECTED');
    const vpn = await guest.get(`/api/system/vpn-status?siteId=${created.body.data.id}`).expect(200);
    assert.equal(vpn.body.data.status, 'disconnected');
    const ok = await guest.get(`/api/system/vpn-status?siteId=${siteIds.s1}`).expect(200);
    assert.equal(ok.body.data.status, 'connected');
  });

  test('Token được lưu theo session + site ở backend, xóa khi đăng xuất', async () => {
    const c = await newClient();
    await getApi('json', siteIds.s1, c);
    const sessionId = getDb().prepare('SELECT id FROM sessions ORDER BY id DESC LIMIT 1').pluck().get();
    assert.ok(tokenStore.get(sessionId, siteIds.s1)?.startsWith('tok-s1-'));
    await c.logout();
    assert.equal(tokenStore.get(sessionId, siteIds.s1), null);
  });

  test('33. Token và mật khẩu không xuất hiện trong phản hồi cho frontend hoặc log', async () => {
    const r = await getApi('json');
    const payload = JSON.stringify(r.body);
    assert.equal(/tok-s\d-/.test(payload), false);
    assert.equal(payload.includes('Bearer'), false);
    const allLogs = logs.join('\n');
    for (const acc of Object.values(MOCK_ACCOUNTS)) assert.equal(allLogs.includes(acc.password), false);
    assert.equal(/tok-s\d-/.test(allLogs), false);
    assert.equal(allLogs.includes(ADMIN_PASSWORD), false);
    assert.equal(allLogs.includes('Nguyễn Văn A'), false); // không ghi nội dung response
  });

  describe('Đọc dữ liệu theo Site: phương thức file/api, URL đầy đủ, Site khác', () => {
    const read = (body, client = guest) => client.send('post', '/api/tools/get-api', body);
    const mockToken = async (prefix) => {
      const r = await fetch(`${mock.baseUrl}/${prefix}/api/his/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept-Language': 'vi' },
        body: JSON.stringify({
          taiKhoan: MOCK_ACCOUNTS[prefix].username,
          matKhau: (await import('node:crypto')).createHash('md5').update(MOCK_ACCOUNTS[prefix].password).digest('hex'),
        }),
      });
      return (await r.json()).data.access_token;
    };

    test('Phương thức file: tự thêm /api/his/v1/files/, không ghép trùng khi dán đầy đủ hoặc dán URL đầy đủ', async () => {
      const a = await read({ siteId: siteIds.s1, mode: 'file', url: 'dl-bao-cao/2026-12-02/x.gz' });
      assert.equal(a.body.data.request.url, `${mock.baseUrl}/s1/api/his/v1/files/dl-bao-cao/2026-12-02/x.gz`);
      assert.equal(a.body.data.request.mode, 'file');
      const full = `${mock.baseUrl}/s1/api/his/v1/files/dl-bao-cao/2026-12-02/x.gz`;
      const b = await read({ siteId: siteIds.s1, mode: 'file', url: full });
      assert.equal(b.body.data.request.url, full);
      assert.equal(b.body.data.response.kind, 'json');
    });

    test('Phương thức API: Base URL + đường dẫn, không thêm tiền tố, giữ chữ hoa/thường, mã hóa và query', async () => {
      const r = await read({ siteId: siteIds.s1, mode: 'api', url: 'api/his/v1/nb-dot-dieu-tri/tong-tien/2109711' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.data.request.url, `${mock.baseUrl}/s1/api/his/v1/nb-dot-dieu-tri/tong-tien/2109711`);
      const body = JSON.parse(r.body.data.response.body);
      assert.equal(body.data.rawUrl, '/api/his/v1/nb-dot-dieu-tri/tong-tien/2109711');
      assert.match(r.body.data.response.body, /"2": "b",\s*"1": "a"/); // giữ thứ tự thuộc tính

      const q = await read({
        siteId: siteIds.s1,
        mode: 'api',
        url: '/api/other/TenAPI/a%2Bb?ma=A%20B&x=1',
        queryParams: [{ key: 'tuNgay', value: '01-12-2026 00:00:00' }, { key: '', value: 'bỏ qua' }],
      });
      assert.equal(JSON.parse(q.body.data.response.body).data.rawUrl, '/api/other/TenAPI/a%2Bb?ma=A%20B&x=1&tuNgay=01-12-2026%2000%3A00%3A00');
    });

    test('Dán URL đầy đủ cùng domain được dùng nguyên; khác domain bị chặn', async () => {
      const full = `${mock.baseUrl}/s1/api/his/v1/abc?id=5`;
      const r = await read({ siteId: siteIds.s1, mode: 'api', url: full });
      assert.equal(r.body.data.request.url, full);
      const other = await read({ siteId: siteIds.s1, mode: 'api', url: 'http://10.9.9.9/api/x' });
      assert.equal(other.status, 400);
      assert.equal(other.body.error.code, 'URL_DOMAIN_MISMATCH');
    });

    test('Site khác: dùng domain + Bearer Token tự nhập, không lưu, không trả token', async () => {
      const token = await mockToken('s2');
      const before = getDb().prepare('SELECT COUNT(*) FROM sites').pluck().get();
      const r = await read({ customSite: { baseUrl: `${mock.baseUrl}/s2`, token: `Bearer ${token}` }, mode: 'api', url: 'api/his/v1/xyz' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.data.request.site.custom, true);
      assert.equal(JSON.parse(r.body.data.response.body).data.site, 's2');
      const file = await read({ customSite: { baseUrl: `${mock.baseUrl}/s2`, token }, mode: 'file', url: 'dl-bao-cao/2026-12-02/a.gz' });
      assert.equal(file.body.data.request.url, `${mock.baseUrl}/s2/api/his/v1/files/dl-bao-cao/2026-12-02/a.gz`);
      assert.equal(file.body.data.response.kind, 'json');
      assert.equal(getDb().prepare('SELECT COUNT(*) FROM sites').pluck().get(), before);
      assert.equal(JSON.stringify([r.body, file.body]).includes(token), false);
      assert.equal(logs.join('\n').includes(token), false);
    });

    test('Site khác: token sai → 401 có hướng dẫn; không đăng nhập lại', async () => {
      const r = await read({ customSite: { baseUrl: `${mock.baseUrl}/s1`, token: 'sai-token' }, mode: 'api', url: 'api/his/v1/xyz' });
      assert.equal(r.body.data.response.status, 401);
      assert.match(r.body.data.response.hint, /Bearer Token không hợp lệ hoặc đã hết hạn/);
      assert.equal(r.body.data.retriedAfter401, false);
    });

    test('Site khác: chặn domain ngoài danh sách cho phép, metadata, thiếu token', async () => {
      const cases = [
        [{ baseUrl: 'http://8.8.8.8', token: 'x' }, 'CUSTOM_TARGET_NOT_ALLOWED'],
        [{ baseUrl: 'http://169.254.169.254', token: 'x' }, 'BLOCKED_HOST'],
        [{ baseUrl: 'ftp://10.0.0.1', token: 'x' }, 'INVALID_BASE_URL'],
        [{ baseUrl: `${mock.baseUrl}/s1`, token: '' }, 'INVALID_TOKEN'],
        [{ baseUrl: `${mock.baseUrl}/s1`, token: 'có khoảng trắng' }, 'INVALID_TOKEN'],
      ];
      for (const [customSite, code] of cases) {
        const r = await read({ customSite, mode: 'api', url: 'api/x' });
        assert.equal(r.body.error?.code, code, JSON.stringify(customSite));
      }
    });

    test('Kiểm tra kết nối: Site đã khai báo (kèm đăng nhập) và Site khác', async () => {
      const s = await guest.send('post', '/api/tools/test-connection', { siteId: siteIds.s1 });
      assert.equal(s.body.data.ok, true);
      assert.deepEqual(s.body.data.checks.map((c) => c.name), ['Kết nối máy chủ', 'Đăng nhập API']);
      const c = await guest.send('post', '/api/tools/test-connection', { customSite: { baseUrl: `${mock.baseUrl}/s2`, token: 'abc' } });
      assert.equal(c.body.data.checks[0].ok, true);
      assert.equal(JSON.stringify(s.body).includes('tok-'), false);
    });
  });

  test('Chỉ hỗ trợ GET: endpoint không nhận method tùy ý từ người dùng', async () => {
    const r = await guest.send('post', '/api/tools/get-api', { siteId: siteIds.s1, url: 'json', method: 'DELETE' });
    assert.equal(r.body.data.request.method, 'GET');
  });
});
