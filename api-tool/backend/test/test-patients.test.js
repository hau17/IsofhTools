import './helpers/env.js';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import request from 'supertest';
import { MOCK_ACCOUNTS, startMockSakura } from './helpers/mock-sakura.js';

const { createApp } = await import('../src/app.js');
const { initDatabase, getDb, closeDatabase } = await import('../src/database/index.js');
const { adminsService } = await import('../src/modules/admins/admins.service.js');
const { runQueue } = await import('../src/modules/test-patients/run.queue.js');
const { recoverRuns, reconcileStaleRuns, cleanupHistory } = await import('../src/modules/test-patients/test-patients.service.js');
const { runsRepository } = await import('../src/modules/test-patients/runs.repository.js');
const { findBlockedKeyword, guessEnvironmentFromUrl } = await import('../src/modules/test-patients/environment.js');
const { SakuraRunClient } = await import('../src/modules/test-patients/sakura-client.js');
const { sitesRepository } = await import('../src/modules/sites/sites.repository.js');

const ADMIN_PASSWORD = 'Admin#Pass123';
const logs = [];
let app;
let mock;
let admin;

async function newClient() {
  const agent = request.agent(app);
  const me = await agent.get('/api/auth/me').expect(200);
  const c = {
    agent,
    csrf: me.body.csrfToken,
    get: (url) => agent.get(url),
    send: (method, url, body) => agent[method](url).set('X-CSRF-Token', c.csrf).send(body ?? {}),
  };
  return c;
}

async function adminClient() {
  const c = await newClient();
  const res = await c.send('post', '/api/auth/login', { username: 'root', password: ADMIN_PASSWORD });
  c.csrf = res.body.csrfToken;
  return c;
}

async function createSite(name, { prefix = 's1', environment = 'TEST', baseUrl } = {}) {
  const res = await admin.send('post', '/api/sites', {
    name,
    baseUrl: baseUrl ?? `${mock.baseUrl}/${prefix}`,
    username: MOCK_ACCOUNTS[prefix].username,
    password: MOCK_ACCOUNTS[prefix].password,
    environment,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

async function grant(siteId, config = {}, { confirm = true } = {}) {
  return admin.send('put', `/api/sites/${siteId}/test-patient-config`, {
    allowTestPatients: true,
    confirmEnvironment: confirm,
    config,
  });
}

async function setSettings(values) {
  const res = await admin.send('put', '/api/settings/test-patients', values);
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

const startRun = (client, body) =>
  client.send('post', '/api/test-patients/runs', { patientType: 'BHYT', count: 2, depositAmount: 5000000, delayMs: 0, ...body });

async function finishedRun(client, runId) {
  await runQueue.whenIdle();
  return (await client.get(`/api/test-patients/runs/${runId}`).expect(200)).body.data;
}

before(async () => {
  for (const m of ['log', 'error', 'warn', 'info']) {
    const orig = console[m];
    console[m] = (...args) => {
      logs.push(args.map(String).join(' '));
      if (process.env.SHOW_LOGS) orig(...args);
    };
  }
  initDatabase(':memory:');
  await adminsService.create({ username: 'root', displayName: 'Root', password: ADMIN_PASSWORD });
  mock = await startMockSakura();
  app = createApp();
  admin = await adminClient();
});

after(async () => {
  await runQueue.whenIdle();
  await mock.close();
  closeDatabase();
});

beforeEach(() => {
  mock.patient.delayMs = 0;
  mock.patient.expireNextToken = false;
  mock.patient.failReceptionAt.clear();
});

describe('Cấu hình site & bảo vệ môi trường', () => {
  test('Site mới: môi trường mặc định UNKNOWN, quyền NB test tắt, không xuất hiện trong danh sách', async () => {
    const res = await admin.send('post', '/api/sites', {
      name: 'NO ENV',
      baseUrl: `${mock.baseUrl}/s1`,
      username: 'user1',
      password: 'Secret#1',
    });
    assert.equal(res.body.data.environment, 'UNKNOWN');
    assert.equal(res.body.data.allowTestPatients, false);
    const r = await grant(res.body.data.id);
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'TEST_PATIENT_NOT_ALLOWED');
    const list = (await (await newClient()).get('/api/test-patients/sites')).body.data;
    assert.equal(list.some((s) => s.id === res.body.data.id), false);
  });

  test('Site PROD không được cấp quyền', async () => {
    const site = await createSite('SITE PROD', { environment: 'PROD' });
    const r = await grant(site.id);
    assert.equal(r.status, 400);
    assert.match(r.body.error.message, /PROD/);
  });

  test('Base URL có dấu hiệu PROD → cảnh báo và chặn dù khai báo TEST', async () => {
    const site = await createSite('URL PROD', { baseUrl: 'http://his-prod.benhvien.example', environment: 'TEST' });
    assert.equal(site.prodSuspected, true);
    const r = await grant(site.id);
    assert.equal(r.status, 400);
    assert.match(r.body.error.message, /dấu hiệu thuộc môi trường PROD/);
    assert.equal(guessEnvironmentFromUrl('https://uat.his.example/'), 'UAT');
    assert.equal(guessEnvironmentFromUrl('http://10.0.2.44:2301'), null);
    assert.equal(guessEnvironmentFromUrl('https://production.example'), 'PROD');
  });

  test('Cần Admin xác minh môi trường trước khi cấp quyền', async () => {
    const site = await createSite('NEED CONFIRM');
    const r = await grant(site.id, {}, { confirm: false });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'ENV_CONFIRMATION_REQUIRED');
    const ok = await grant(site.id);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.allowTestPatients, true);
    assert.ok(ok.body.data.envConfirmedAt);
  });

  test('Đổi Base URL/môi trường → tự thu hồi quyền', async () => {
    const site = await createSite('REVOKE ME');
    await grant(site.id);
    const res = await admin.send('put', `/api/sites/${site.id}`, {
      name: 'REVOKE ME',
      baseUrl: `${mock.baseUrl}/s1/`,
      username: 'user1',
      environment: 'UAT',
    });
    assert.equal(res.body.data.allowTestPatients, false);
    assert.equal(res.body.data.envConfirmedAt, null);
  });

  test('Guest không gọi được API cấu hình; cấu hình ID không hợp lệ bị từ chối', async () => {
    const guest = await newClient();
    await guest.get('/api/sites/1/test-patient-config').expect(401);
    await guest.get('/api/settings/test-patients').expect(401);
    const site = await createSite('BAD CFG');
    const r = await grant(site.id, { order: { dichVuId: -5 } });
    assert.equal(r.status, 400);
  });

  test('Backend chặn tạo lượt trên site không đủ điều kiện (kể cả gọi API trực tiếp)', async () => {
    const site = await createSite('NOT GRANTED');
    const guest = await newClient();
    const r = await startRun(guest, { siteId: site.id });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'TEST_PATIENT_FORBIDDEN');
  });
});

describe('Lượt chạy tạo người bệnh test', () => {
  let siteA;
  let siteB;
  before(async () => {
    siteA = await createSite('SAKURA TEST NB', { prefix: 's1' });
    siteB = await createSite('SAKURA UAT NB', { prefix: 's2', environment: 'UAT' });
    assert.equal((await grant(siteA.id)).status, 200);
    assert.equal((await grant(siteB.id)).status, 200);
    await setSettings({ runsPerMinute: 100 });
  });

  test('Chọn site UAT: mọi request tạo NB chỉ tới host của site đó, PROD bị từ chối', async () => {
    const prod = await createSite('SAKURA PROD NB', { prefix: 's1', environment: 'PROD' });
    const uat = await createSite('SAKURA UAT ONLY', { prefix: 's2', environment: 'UAT' });
    assert.equal((await grant(prod.id)).status, 400);
    assert.equal((await grant(uat.id)).status, 200);

    const guest = await newClient();
    const denied = await startRun(guest, { siteId: prod.id, count: 1 });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'TEST_PATIENT_FORBIDDEN');

    const callsBefore = mock.patient.patientCalls.length;
    const run = await finishedRun(guest, (await startRun(guest, { siteId: uat.id, count: 2 })).body.data.id);
    assert.equal(run.status, 'completed');
    assert.equal(run.siteId, uat.id);

    const names = new Set(run.jobs.map((j) => j.tenNb));
    const related = mock.patient.patientCalls.slice(callsBefore).filter((c) => {
      if (c.body?.tenNb && names.has(c.body.tenNb)) return true;
      const dotId = c.body?.nbDotDieuTriId;
      if (typeof dotId === 'number') {
        const dot = mock.patient.dots.get(dotId);
        return dot && names.has(dot.tenNb);
      }
      return false;
    });
    assert.ok(related.length >= 2, 'phải có request tạo người bệnh');
    for (const call of related) {
      assert.equal(call.site, 's2', `request rơi vào site ${call.site} thay vì UAT (s2)`);
      assert.match(call.token, /^tok-s2-/);
    }
    assert.equal(related.some((c) => c.site === 's1'), false);
    for (const job of run.jobs) {
      assert.equal(mock.patient.dots.get(job.nbDotDieuTriId).site, 's2');
    }
  });

  test('Danh sách site cho Guest chỉ gồm site đã cấp quyền', async () => {
    const list = (await (await newClient()).get('/api/test-patients/sites')).body.data.map((s) => s.name);
    for (const name of ['SAKURA TEST NB', 'SAKURA UAT NB', 'NEED CONFIRM']) assert.ok(list.includes(name), name);
    for (const name of ['NO ENV', 'SITE PROD', 'URL PROD', 'REVOKE ME', 'NOT GRANTED']) assert.equal(list.includes(name), false, name);
  });

  test('BHYT: tạo NB → tiếp đón → chỉ định → tạm ứng thành công, dữ liệu hợp lệ', async () => {
    const guest = await newClient();
    const res = await startRun(guest, { siteId: siteA.id, count: 3, depositAmount: 1234000 });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.match(res.body.data.id, /^[0-9a-f-]{36}$/);
    const run = await finishedRun(guest, res.body.data.id);
    assert.equal(run.status, 'completed');
    assert.equal(run.successCount, 3);
    for (const job of run.jobs) {
      assert.equal(job.status, 'success');
      assert.equal(job.steps.kiosk.status, 'disabled');
      for (const k of ['reception', 'order', 'deposit']) assert.equal(job.steps[k].status, 'success');
      assert.match(job.maBh, /^DN4\d{7}$/);
      const dot = mock.patient.dots.get(job.nbDotDieuTriId);
      assert.ok([1, 2].includes(dot.gioiTinh));
      assert.equal(dot.tenNb, job.tenNb);
      assert.equal(dot.maBh, job.maBh);
      assert.ok(job.maNb && job.maHoSo && job.soPhieuTamUng);
      assert.equal(job.errorCode, null);
      const dep = mock.patient.deposits.find((d) => d.dotId === job.nbDotDieuTriId);
      assert.equal(dep.amount, 1234000);
    }
    assert.equal(new Set(run.jobs.map((j) => j.maBh)).size, 3);
    const reception = mock.patient.patientCalls.find((c) => c.path.endsWith('nb-dot-dieu-tri') && c.body.tenNb === run.jobs[0].tenNb);
    const now = new Date();
    assert.equal(reception.body.nbTheBaoHiem.tuNgay, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`);
    assert.equal(reception.body.doiTuong, 2);
    assert.equal(reception.body.quayTiepDonId, 1);
  });

  test('Không BHYT: body tiếp đón theo collection (doiTuong 1, quầy 4, maDoiTuongKcbId 53, không thẻ)', async () => {
    const guest = await newClient();
    const run = await finishedRun(guest, (await startRun(guest, { siteId: siteA.id, patientType: 'DV', count: 1 })).body.data.id);
    assert.equal(run.status, 'completed');
    assert.equal(run.jobs[0].maBh, null);
    const call = mock.patient.patientCalls.find((c) => c.body.tenNb === run.jobs[0].tenNb && c.path.endsWith('nb-dot-dieu-tri'));
    assert.equal(call.body.doiTuong, 1);
    assert.equal(call.body.quayTiepDonId, 4);
    assert.equal(call.body.maDoiTuongKcbId, 53);
    assert.equal(call.body.nbTheBaoHiem.maThe, undefined);
  });

  test('Bật bước lấy số kiosk: dùng cùng tên/ngày sinh với tiếp đón', async () => {
    const site = await createSite('KIOSK SITE');
    await grant(site.id, { enableKiosk: true });
    const guest = await newClient();
    const run = await finishedRun(guest, (await startRun(guest, { siteId: site.id, count: 1 })).body.data.id);
    assert.equal(run.jobs[0].steps.kiosk.status, 'success');
    const kiosk = mock.patient.patientCalls.find((c) => c.path.endsWith('nb-lay-so-tiep-don') && c.body.tenNb === run.jobs[0].tenNb);
    const rec = mock.patient.patientCalls.find((c) => c.path.endsWith('nb-dot-dieu-tri') && c.body.tenNb === run.jobs[0].tenNb);
    const [y, m, d] = kiosk.body.ngaySinh.slice(0, 10).split('-');
    assert.match(kiosk.body.ngaySinh, /^\d{4}-\d{2}-\d{2} 00:00:00$/);
    assert.equal(rec.body.ngaySinh, `${d}/${m}/${y} 00:00:00`);
    assert.equal(rec.body.gioiTinh, kiosk.body.gioiTinh);
  });

  test('Bước lỗi: ghi nhận bước, HTTP status, nội dung; không chạy bước phụ thuộc; vẫn xử lý NB tiếp theo', async () => {
    const site = await createSite('ORDER FAIL');
    await grant(site.id, { order: { phongThucHienId: 999 } });
    const guest = await newClient();
    const run = await finishedRun(guest, (await startRun(guest, { siteId: site.id, count: 2 })).body.data.id);
    assert.equal(run.status, 'failed');
    assert.equal(run.processed, 2);
    for (const job of run.jobs) {
      assert.equal(job.status, 'failed');
      assert.equal(job.failedStep, 'order');
      assert.equal(job.errorCode, 'HTTP_500');
      assert.equal(job.steps.order.code, 'HTTP_500');
      assert.match(job.errorMessage, /Lỗi máy chủ khi chỉ định/);
      assert.equal(job.steps.reception.status, 'success');
      assert.equal(job.steps.deposit.status, 'not_run');
    }
  });

  test('Chỉ định trả code 0 nhưng bản ghi có lỗi (phòng không gán dịch vụ) → thất bại, không thu tạm ứng', async () => {
    const site = await createSite('ROOM MISMATCH');
    await grant(site.id, { order: { phongThucHienId: 96 } });
    const guest = await newClient();
    const depositsBefore = mock.patient.deposits.length;
    const run = await finishedRun(guest, (await startRun(guest, { siteId: site.id, count: 1 })).body.data.id);
    const job = run.jobs[0];
    assert.equal(run.status, 'failed');
    assert.equal(job.failedStep, 'order');
    assert.match(job.errorMessage, /không được thực hiện ở phòng.*mã 7812/);
    assert.equal(job.steps.deposit.status, 'not_run');
    assert.equal(mock.patient.deposits.length, depositsBefore);
  });

  test('Tạm ứng trả trạng thái khác 40 → thất bại; một NB lỗi tiếp đón → Hoàn thành một phần', async () => {
    const site = await createSite('DEPOSIT FAIL');
    await grant(site.id, { deposit: { caLamViecId: 999 } });
    const guest = await newClient();
    const run = await finishedRun(guest, (await startRun(guest, { siteId: site.id, count: 1 })).body.data.id);
    assert.equal(run.jobs[0].failedStep, 'deposit');
    assert.match(run.jobs[0].errorMessage, /mong đợi 40/);

    mock.patient.failReceptionAt.add(mock.patient.receptionCount + 2);
    const run2 = await finishedRun(guest, (await startRun(guest, { siteId: siteA.id, count: 3 })).body.data.id);
    assert.equal(run2.status, 'partial');
    assert.equal(run2.successCount, 2);
    assert.equal(run2.failCount, 1);
    assert.equal(run2.jobs[1].failedStep, 'reception');
    assert.equal(run2.jobs[1].steps.order.status, 'not_run');
  });

  test('SAKURA trả 401 → đăng nhập lại và gửi lại đúng 1 lần', async () => {
    mock.patient.expireNextToken = true;
    const guest = await newClient();
    const run = await finishedRun(guest, (await startRun(guest, { siteId: siteA.id, count: 1 })).body.data.id);
    assert.equal(run.status, 'completed');
  });

  test('Giới hạn concurrency: vượt giới hạn thì chờ trong hàng đợi, chạy lần lượt', async () => {
    await setSettings({ maxConcurrentRuns: 1 });
    mock.patient.delayMs = 20;
    const c1 = await newClient();
    const c2 = await newClient();
    const r1 = (await startRun(c1, { siteId: siteA.id, count: 2 })).body.data;
    const r2 = (await startRun(c2, { siteId: siteB.id, count: 2 })).body.data;
    assert.equal(r2.status, 'queued');
    assert.equal(r2.queuePosition, 1);
    const f1 = await finishedRun(c1, r1.id);
    const f2 = await finishedRun(c2, r2.id);
    assert.equal(f1.status, 'completed');
    assert.equal(f2.status, 'completed');
    assert.ok(f2.startedAt >= f1.finishedAt, 'lượt 2 phải bắt đầu sau khi lượt 1 kết thúc');
  });

  test('Nhiều lượt song song không lẫn dữ liệu (nbDotDieuTriId, số tiền, site)', async () => {
    await setSettings({ maxConcurrentRuns: 3 });
    mock.patient.delayMs = 15;
    const clients = await Promise.all([newClient(), newClient(), newClient()]);
    const specs = [
      { siteId: siteA.id, depositAmount: 1000000, prefix: 's1' },
      { siteId: siteB.id, depositAmount: 2000000, prefix: 's2' },
      { siteId: siteA.id, depositAmount: 3000000, prefix: 's1', patientType: 'DV' },
    ];
    const runs = await Promise.all(specs.map((s, i) => startRun(clients[i], { ...s, count: 3 }).then((r) => r.body.data)));
    const done = await Promise.all(runs.map((r, i) => finishedRun(clients[i], r.id)));
    assert.ok(done[1].startedAt < done[0].finishedAt, 'các lượt phải chạy song song');
    done.forEach((run, i) => {
      assert.equal(run.status, 'completed');
      for (const job of run.jobs) {
        const dot = mock.patient.dots.get(job.nbDotDieuTriId);
        assert.equal(dot.tenNb, job.tenNb);
        assert.equal(dot.site, specs[i].prefix);
        const deposits = mock.patient.deposits.filter((d) => d.dotId === job.nbDotDieuTriId);
        assert.equal(deposits.length, 1);
        assert.equal(deposits[0].amount, specs[i].depositAmount);
        assert.equal(mock.patient.orders.filter((o) => o.dotId === job.nbDotDieuTriId).length, 1);
      }
    });
    await setSettings({ maxConcurrentRuns: 2 });
  });

  test('Trạng thái lượt truy xuất được từ tab/phiên khác (tải lại trang)', async () => {
    const owner = await newClient();
    const runId = (await startRun(owner, { siteId: siteA.id, count: 1 })).body.data.id;
    await runQueue.whenIdle();
    const otherTab = await newClient();
    const detail = (await otherTab.get(`/api/test-patients/runs/${runId}`).expect(200)).body.data;
    assert.equal(detail.status, 'completed');
    assert.equal(detail.isMine, false);
    const list = (await owner.get('/api/test-patients/runs')).body.data;
    assert.equal(list.find((r) => r.id === runId).isMine, true);
  });

  test('Giới hạn số NB mỗi lượt, hàng đợi đầy, dữ liệu không hợp lệ', async () => {
    await setSettings({ maxPatientsPerRun: 5, maxConcurrentRuns: 1, maxQueuedRuns: 1 });
    const guest = await newClient();
    assert.equal((await startRun(guest, { siteId: siteA.id, count: 6 })).status, 400);
    assert.equal((await startRun(guest, { siteId: siteA.id, patientType: 'XYZ' })).status, 400);
    assert.equal((await startRun(guest, { siteId: siteA.id, depositAmount: -1 })).status, 400);
    mock.patient.delayMs = 30;
    await startRun(guest, { siteId: siteA.id, count: 2 });
    await startRun(guest, { siteId: siteA.id, count: 1 });
    const full = await startRun(guest, { siteId: siteA.id, count: 1 });
    assert.equal(full.status, 429);
    assert.equal(full.body.error.code, 'QUEUE_FULL');
    await runQueue.whenIdle();
    await setSettings({ maxPatientsPerRun: 50, maxConcurrentRuns: 2, maxQueuedRuns: 20 });
  });

  test('Hủy lượt: chỉ người tạo/Admin; lượt đang chờ hủy ngay, lượt đang chạy dừng sau NB hiện tại', async () => {
    await setSettings({ maxConcurrentRuns: 1 });
    mock.patient.delayMs = 30;
    const owner = await newClient();
    const running = (await startRun(owner, { siteId: siteA.id, count: 4 })).body.data;
    const queued = (await startRun(owner, { siteId: siteA.id, count: 2 })).body.data;
    const stranger = await newClient();
    assert.equal((await stranger.send('post', `/api/test-patients/runs/${queued.id}/cancel`)).status, 403);
    const c = await owner.send('post', `/api/test-patients/runs/${queued.id}/cancel`);
    assert.equal(c.body.data.status, 'cancelled');
    assert.equal(c.body.data.jobs.length, 0); // chưa NB nào được xử lý → không có bản ghi chi tiết
    assert.equal(c.body.data.notRunCount, 2);
    await new Promise((r) => setTimeout(r, 50));
    await owner.send('post', `/api/test-patients/runs/${running.id}/cancel`).expect(200);
    const done = await finishedRun(owner, running.id);
    assert.equal(done.status, 'cancelled');
    assert.ok(done.jobs.length < 4 && done.notRunCount > 0);
    assert.equal(done.successCount + done.failCount + done.notRunCount, 4);
    assert.ok(done.jobs.every((j) => j.status === 'success' || j.status === 'failed'));
    await setSettings({ maxConcurrentRuns: 2 });
  });

  test('Admin khóa site giữa lượt → các NB còn lại bị bỏ qua', async () => {
    const site = await createSite('LOCK MID RUN');
    await grant(site.id);
    mock.patient.delayMs = 30;
    const guest = await newClient();
    const runId = (await startRun(guest, { siteId: site.id, count: 5, delayMs: 20 })).body.data.id;
    await new Promise((r) => setTimeout(r, 120));
    await admin.send('patch', `/api/sites/${site.id}/lock`).expect(200);
    const run = await finishedRun(guest, runId);
    assert.ok(['partial', 'failed'].includes(run.status));
    assert.ok(run.notRunCount > 0 && run.jobs.length < 5);
    assert.match(run.message, /không còn đủ điều kiện/);
    assert.equal((await startRun(guest, { siteId: site.id })).status, 403);
  });

  test('Site có cụm từ "his" trong tên hoặc Base URL → không cấp quyền, không tạo lượt', async () => {
    assert.equal(findBlockedKeyword({ name: 'BV HIS UAT', base_url: 'http://10.0.0.1' }), 'his');
    assert.equal(findBlockedKeyword({ name: 'BV UAT', base_url: 'https://sakurahis.bv.example/api' }), 'his');
    assert.equal(findBlockedKeyword({ name: 'BV UAT', base_url: 'http://10.0.0.1:2301/His' }), 'his');
    assert.equal(findBlockedKeyword({ name: 'SAKURA UAT', base_url: 'http://10.0.0.1:2301' }), null);

    const byName = await createSite('SAKURA HIS UAT', { prefix: 's2', environment: 'UAT' });
    const r1 = await grant(byName.id);
    assert.equal(r1.status, 400);
    assert.match(r1.body.error.message, /"his"/);
    const byUrl = await createSite('BV UAT URL', { baseUrl: 'http://uat-his.benhvien.example', environment: 'UAT' });
    assert.equal((await grant(byUrl.id)).status, 400);

    const renamed = await createSite('SAKURA RENAME', { prefix: 's2', environment: 'UAT' });
    assert.equal((await grant(renamed.id)).status, 200);
    await admin
      .send('put', `/api/sites/${renamed.id}`, { name: 'SAKURA HIS RENAME', baseUrl: `${mock.baseUrl}/s2`, username: 'user2', environment: 'UAT' })
      .expect(200);
    const guest = await newClient();
    const list = (await guest.get('/api/test-patients/sites')).body.data;
    assert.equal(list.some((s) => [byName.id, byUrl.id, renamed.id].includes(s.id)), false);
    const before = mock.patient.patientCalls.length;
    const denied = await startRun(guest, { siteId: renamed.id, count: 1 });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error.code, 'TEST_PATIENT_FORBIDDEN');
    await runQueue.whenIdle();
    assert.equal(mock.patient.patientCalls.length, before);
  });

  test('Đổi tên site thành có "his" giữa lượt → dừng, NB còn lại không được gửi đi', async () => {
    const site = await createSite('RENAME MID RUN', { prefix: 's2', environment: 'UAT' });
    await grant(site.id);
    mock.patient.delayMs = 30;
    const guest = await newClient();
    const callsBefore = mock.patient.patientCalls.length;
    const runId = (await startRun(guest, { siteId: site.id, count: 5, delayMs: 20 })).body.data.id;
    await new Promise((r) => setTimeout(r, 120));
    await admin
      .send('put', `/api/sites/${site.id}`, { name: 'RENAME MID RUN his', baseUrl: `${mock.baseUrl}/s2`, username: 'user2', environment: 'UAT' })
      .expect(200);
    const run = await finishedRun(guest, runId);
    assert.ok(run.notRunCount > 0);
    // Mọi lần tiếp đón đã gửi đều tương ứng một NB có trong lịch sử — các NB "chưa thực hiện" không hề được gửi đi.
    const recorded = new Set(run.jobs.map((j) => j.tenNb));
    const receptions = mock.patient.patientCalls.slice(callsBefore).filter((c) => c.path.endsWith('nb-dot-dieu-tri'));
    assert.equal(receptions.length, run.jobs.length);
    assert.ok(receptions.every((c) => recorded.has(c.body.tenNb)));
  });

  test('Chốt chặn cuối ở HTTP client: site PROD / có "his" / đổi Base URL → không gửi request nào', async () => {
    const row = sitesRepository.findById(siteA.id);
    const loginsBefore = mock.patient.loginCalls.length;
    const callsBefore = mock.patient.patientCalls.length;

    const prod = new SakuraRunClient({ ...row, environment: 'PROD' });
    await assert.rejects(prod.login(), { code: 'TEST_PATIENT_FORBIDDEN' });
    await assert.rejects(prod.post('/api/his/v1/nb-dot-dieu-tri', {}), { code: 'TEST_PATIENT_FORBIDDEN' });

    const his = new SakuraRunClient({ ...row, name: 'his site' });
    await assert.rejects(his.post('/api/his/v1/nb-dot-dieu-tri', {}), { code: 'TEST_PATIENT_FORBIDDEN' });

    const moved = new SakuraRunClient(row);
    await moved.login();
    moved.site = { ...row, base_url: `${mock.baseUrl}/s2` };
    await assert.rejects(moved.post('/api/his/v1/nb-dot-dieu-tri', {}), { code: 'TEST_PATIENT_TARGET_CHANGED' });

    assert.deepEqual(mock.patient.loginCalls.slice(loginsBefore), ['s1']);
    assert.equal(mock.patient.patientCalls.length, callsBefore);
  });

  test('Dữ liệu site bị sửa thành PROD trong DB khi lượt đang chờ → worker chặn, không gửi request', async () => {
    await setSettings({ maxConcurrentRuns: 1 });
    mock.patient.delayMs = 30;
    const site = await createSite('TAMPER QUEUED', { prefix: 's2', environment: 'UAT' });
    await grant(site.id);
    const guest = await newClient();
    const blocker = (await startRun(guest, { siteId: siteA.id, count: 2 })).body.data;
    const queued = (await startRun(guest, { siteId: site.id, count: 2 })).body.data;
    assert.equal(queued.status, 'queued');
    getDb().prepare("UPDATE sites SET environment = 'PROD' WHERE id = ?").run(site.id);
    const loginsBefore = mock.patient.loginCalls.filter((s) => s === 's2').length;

    await finishedRun(guest, blocker.id);
    const run = await finishedRun(guest, queued.id);
    assert.equal(run.status, 'failed');
    assert.match(run.message, /PROD/);
    assert.equal(run.jobs.length, 0);
    assert.equal(run.notRunCount, 2);
    assert.equal(mock.patient.loginCalls.filter((s) => s === 's2').length, loginsBefore);
    await setSettings({ maxConcurrentRuns: 2 });
  });

  test('Nhiều người dùng cùng lúc gửi tạo lượt lên PROD / "his" / UAT → chỉ UAT chạy, không request nào lọt sang site khác', async () => {
    const db = getDb();
    const prod = await createSite('CONCURRENT PROD', { prefix: 's1', environment: 'PROD' });
    const his = await createSite('CONCURRENT HIS', { prefix: 's1', environment: 'UAT' });
    for (const s of [prod, his]) {
      db.prepare('UPDATE sites SET allow_test_patients = 1, env_confirmed_at = ? WHERE id = ?').run(new Date().toISOString(), s.id);
    }
    const callsBefore = mock.patient.patientCalls.length;
    const loginsBefore = mock.patient.loginCalls.length;

    const clients = await Promise.all(Array.from({ length: 12 }, () => newClient()));
    const targets = clients.map((_, i) => [prod.id, his.id, siteB.id][i % 3]);
    const results = await Promise.all(clients.map((c, i) => startRun(c, { siteId: targets[i], count: 1 })));
    results.forEach((r, i) => {
      if (targets[i] === siteB.id) assert.equal(r.status, 202, JSON.stringify(r.body));
      else {
        assert.equal(r.status, 403, JSON.stringify(r.body));
        assert.equal(r.body.error.code, 'TEST_PATIENT_FORBIDDEN');
      }
    });
    await runQueue.whenIdle();

    const newCalls = mock.patient.patientCalls.slice(callsBefore);
    assert.ok(newCalls.length > 0);
    assert.ok(newCalls.every((c) => c.site === 's2'), 'mọi request phải tới site UAT (s2)');
    assert.ok(mock.patient.loginCalls.slice(loginsBefore).every((s) => s === 's2'));
  });

  test('VPN/site không truy cập được → lượt thất bại, không gọi API tạo dữ liệu', async () => {
    const site = await createSite('OFFLINE', { baseUrl: 'http://127.0.0.1:1', environment: 'DEV' });
    await grant(site.id);
    const guest = await newClient();
    const before = mock.patient.patientCalls.length;
    const run = await finishedRun(guest, (await startRun(guest, { siteId: site.id, count: 2 })).body.data.id);
    assert.equal(run.status, 'failed');
    assert.match(run.message, /VPN/);
    assert.equal(run.jobs.length, 0);
    assert.equal(run.notRunCount, 2);
    assert.equal(mock.patient.patientCalls.length, before);
  });

  test('Khởi động lại khi đang chạy → lượt "bị gián đoạn", không tự chạy lại', async () => {
    const db = getDb();
    const id = '11111111-2222-4333-8444-555555555555';
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO test_patient_runs (id, site_id, site_name, patient_type, total, deposit_amount, delay_ms, steps, status, created_at, started_at)
       VALUES (?, ?, 'X', 'DV', 3, 1000, 0, 'reception,order,deposit', 'running', ?, ?)`,
    ).run(id, siteA.id, now, now);
    db.prepare("INSERT INTO test_patient_jobs (run_id, seq, ten_nb, ma_nb, status, created_at, finished_at) VALUES (?, 1, 'A', 'NB1', 'success', ?, ?)").run(id, now, now);
    db.prepare("INSERT INTO test_patient_jobs (run_id, seq, ten_nb, ma_nb, nb_dot_dieu_tri_id, status, created_at) VALUES (?, 2, 'B', 'NB2', 77, 'running', ?)").run(id, now);
    recoverRuns();
    const run = (await admin.get(`/api/test-patients/runs/${id}`)).body.data;
    assert.equal(run.status, 'interrupted');
    assert.equal(run.successCount, 1); // tính lại từ bảng chi tiết
    assert.equal(run.failCount, 1);
    assert.equal(run.notRunCount, 1);
    assert.equal(run.jobs[1].status, 'failed');
    assert.equal(run.jobs[1].errorCode, 'INTERRUPTED');
    assert.equal(run.jobs[1].maNb, 'NB2'); // mã NB đã lưu ở mốc tiếp đón vẫn tra cứu được
    assert.equal(run.jobs[1].steps.reception.status, 'success'); // đã có đợt điều trị → tiếp đón thành công
    assert.equal(run.jobs[1].steps.order.uncertain, true);
    assert.equal(run.jobs[1].steps.deposit.status, 'not_run');
  });

  test('Token và mật khẩu không xuất hiện trong database, phản hồi hoặc log', async () => {
    const dump = JSON.stringify([
      getDb().prepare('SELECT * FROM test_patient_runs').all(),
      getDb().prepare('SELECT * FROM test_patient_jobs').all(),
      getDb().prepare('SELECT * FROM sites').all(),
    ]);
    assert.equal(/tok-s\d-/.test(dump), false);
    assert.equal(dump.includes('Secret#1'), false);
    const list = JSON.stringify((await (await newClient()).get('/api/test-patients/runs')).body);
    assert.equal(/tok-s\d-|Bearer/.test(list), false);
    const allLogs = logs.join('\n');
    assert.equal(/tok-s\d-/.test(allLogs), false);
    assert.equal(allLogs.includes('Secret#'), false);
  });

  test('Giới hạn tần suất tạo lượt theo phiên', async () => {
    await setSettings({ runsPerMinute: 2 });
    const guest = await newClient();
    assert.equal((await startRun(guest, { siteId: siteA.id, count: 1 })).status, 202);
    assert.equal((await startRun(guest, { siteId: siteA.id, count: 1 })).status, 202);
    const third = await startRun(guest, { siteId: siteA.id, count: 1 });
    assert.equal(third.status, 429);
    await runQueue.whenIdle();
    await setSettings({ runsPerMinute: 100 });
  });

  test('Giờ máy chủ SAKURA nhanh hơn máy ứng dụng → thời gian chỉ định theo giờ máy chủ (không lỗi 7628)', async () => {
    mock.patient.serverClockAheadMs = 15000;
    try {
      const guest = await newClient();
      const run = await finishedRun(guest, (await startRun(guest, { siteId: siteA.id, count: 1 })).body.data.id);
      assert.equal(run.status, 'completed', JSON.stringify(run.jobs));
    } finally {
      mock.patient.serverClockAheadMs = 0;
    }
  });

  test('Ghi DB tối thiểu: 3 lần ghi chi tiết mỗi NB, ghi trùng không tạo bản ghi mới', async () => {
    const original = runsRepository.upsertJob;
    const writes = [];
    runsRepository.upsertJob = (runId, seq, fields) => {
      writes.push({ runId, seq, keys: Object.keys(fields) });
      return original.call(runsRepository, runId, seq, fields);
    };
    try {
      const guest = await newClient();
      const runId = (await startRun(guest, { siteId: siteA.id, count: 4 })).body.data.id;
      const run = await finishedRun(guest, runId);
      assert.equal(run.status, 'completed');
      const mine = writes.filter((w) => w.runId === runId);
      assert.equal(mine.length, 4 * 3); // bắt đầu NB, tạo được NB trên SAKURA, kết thúc NB
      // gọi lại cùng (run_id, seq) → vẫn 1 bản ghi
      original.call(runsRepository, runId, 1, { status: 'success', finished_at: new Date().toISOString() });
      assert.equal(getDb().prepare('SELECT COUNT(*) FROM test_patient_jobs WHERE run_id = ?').pluck().get(runId), 4);
    } finally {
      runsRepository.upsertJob = original;
    }
  });

  test('Lỗi ghi lịch sử chi tiết không làm dừng lượt, bộ đếm cuối vẫn chính xác', async () => {
    const original = runsRepository.upsertJob;
    runsRepository.upsertJob = () => {
      throw new Error('SQLITE_BUSY giả lập');
    };
    try {
      const guest = await newClient();
      const run = await finishedRun(guest, (await startRun(guest, { siteId: siteA.id, count: 2 })).body.data.id);
      assert.equal(run.status, 'completed');
      assert.equal(run.successCount, 2);
      assert.match(run.message, /lỗi khi ghi lịch sử/);
    } finally {
      runsRepository.upsertJob = original;
    }
  });

  test('Đối soát: lượt "running" không còn tiến trình xử lý → "bị gián đoạn"', async () => {
    const id = '22222222-3333-4444-8555-666666666666';
    const now = new Date().toISOString();
    getDb()
      .prepare(
        `INSERT INTO test_patient_runs (id, site_id, site_name, patient_type, total, deposit_amount, delay_ms, steps, status, created_at, started_at)
         VALUES (?, ?, 'X', 'BHYT', 1, 1000, 0, 'reception,order,deposit', 'running', ?, ?)`,
      )
      .run(id, siteA.id, now, now);
    assert.ok(reconcileStaleRuns() >= 1);
    assert.equal(getDb().prepare('SELECT status FROM test_patient_runs WHERE id = ?').pluck().get(id), 'interrupted');
  });

  test('Danh sách lịch sử: phân trang, lọc site/trạng thái/thời gian/của tôi, không kèm chi tiết NB', async () => {
    const guest = await newClient();
    const p1 = (await guest.get('/api/test-patients/runs?page=1&pageSize=3')).body;
    assert.equal(p1.data.length, 3);
    assert.ok(p1.meta.total > 3);
    assert.equal(p1.data[0].jobs, undefined);
    assert.ok(p1.data[0].createdAt >= p1.data[1].createdAt);
    const p2 = (await guest.get('/api/test-patients/runs?page=2&pageSize=3')).body;
    assert.equal(p2.data.some((r) => p1.data.some((x) => x.id === r.id)), false);

    const bySite = (await guest.get(`/api/test-patients/runs?siteId=${siteB.id}&pageSize=100`)).body.data;
    assert.ok(bySite.length > 0 && bySite.every((r) => r.siteId === siteB.id));
    const byStatus = (await guest.get('/api/test-patients/runs?status=failed&pageSize=100')).body.data;
    assert.ok(byStatus.every((r) => r.status === 'failed'));
    const future = (await guest.get(`/api/test-patients/runs?from=${encodeURIComponent(new Date(Date.now() + 86400000).toISOString())}`)).body;
    assert.equal(future.meta.total, 0);
    assert.equal((await guest.get('/api/test-patients/runs?mine=1')).body.meta.total, 0);
    assert.equal((await guest.get('/api/test-patients/runs?status=xyz')).status, 400);
    const sites = (await guest.get('/api/test-patients/history-sites')).body.data;
    assert.ok(sites.some((s) => s.id === siteA.id));
  });

  test('Tự động dọn lịch sử quá hạn: chỉ lượt đã kết thúc, xóa kèm chi tiết, không gọi SAKURA', async () => {
    const db = getDb();
    const old = new Date(Date.now() - 4 * 86400000).toISOString();
    const insertRun = db.prepare(
      `INSERT INTO test_patient_runs (id, site_id, site_name, patient_type, total, deposit_amount, delay_ms, steps, status, created_at)
       VALUES (?, ?, 'X', 'DV', 1, 1000, 0, 'reception,order,deposit', ?, ?)`,
    );
    const ids = { oldDone: crypto.randomUUID(), oldRunning: crypto.randomUUID(), oldQueued: crypto.randomUUID() };
    insertRun.run(ids.oldDone, siteA.id, 'completed', old);
    insertRun.run(ids.oldRunning, siteA.id, 'running', old);
    insertRun.run(ids.oldQueued, siteA.id, 'queued', old);
    db.prepare("INSERT INTO test_patient_jobs (run_id, seq, ten_nb, status, created_at) VALUES (?, 1, 'Z', 'success', ?)").run(ids.oldDone, old);
    const recentCount = db.prepare("SELECT COUNT(*) FROM test_patient_runs WHERE created_at > ?").pluck().get(old);
    const callsBefore = mock.patient.patientCalls.length + mock.patient.loginCalls.length;

    assert.equal((await admin.send('put', '/api/settings/test-patients', { historyRetentionDays: 5 })).status, 400);
    await setSettings({ historyRetentionDays: 7 });
    assert.equal(await cleanupHistory(), 0); // 4 ngày < 7 ngày → giữ
    await setSettings({ historyRetentionDays: 3 });
    assert.ok((await cleanupHistory()) >= 1);

    const remaining = (id) => db.prepare('SELECT COUNT(*) FROM test_patient_runs WHERE id = ?').pluck().get(id);
    assert.equal(remaining(ids.oldDone), 0);
    assert.equal(db.prepare('SELECT COUNT(*) FROM test_patient_jobs WHERE run_id = ?').pluck().get(ids.oldDone), 0);
    assert.equal(remaining(ids.oldRunning), 1); // đang chạy → không xóa
    assert.equal(remaining(ids.oldQueued), 1); // đang chờ → không xóa
    assert.equal(db.prepare("SELECT COUNT(*) FROM test_patient_runs WHERE created_at > ?").pluck().get(old), recentCount);
    assert.equal(mock.patient.patientCalls.length + mock.patient.loginCalls.length, callsBefore);
    db.prepare('DELETE FROM test_patient_runs WHERE id IN (?, ?)').run(ids.oldRunning, ids.oldQueued);
  });

  test('Cấu hình hệ thống: chỉ Admin, kiểm tra giới hạn', async () => {
    const r = await admin.send('put', '/api/settings/test-patients', { maxConcurrentRuns: 0 });
    assert.equal(r.status, 400);
    const g = await admin.get('/api/settings/test-patients').expect(200);
    assert.ok(g.body.data.settings.find((s) => s.key === 'maxConcurrentRuns'));
    assert.ok('running' in g.body.data.queue);
  });
});
