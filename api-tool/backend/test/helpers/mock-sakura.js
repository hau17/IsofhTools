import crypto from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

/** Tài khoản API giả lập cho từng "site" (phân biệt bằng tiền tố đường dẫn /s1, /s2). */
export const MOCK_ACCOUNTS = {
  s1: { username: 'user1', password: 'Secret#1' },
  s2: { username: 'user2', password: 'Secret#2' },
};

const PATIENT_PATHS = ['/api/his/v1/nb-lay-so-tiep-don', '/api/his/v1/nb-dot-dieu-tri', '/api/his/v1/nb-dv-kham', '/api/his/v1/nb-tam-ung'];

export const SAMPLE_JSON_TEXT = '{"maBaoCao":"BC01","soLuong":3,"id":12345678901234567890,"items":[{"ten":"Nguyễn Văn A"}]}';

/**
 * Máy chủ giả lập API SAKURA để kiểm thử: đăng nhập MD5, GET file JSON/gzip,
 * mã lỗi HTTP, timeout, file lớn, redirect...
 */
export function startMockSakura({ port: listenPort = 0 } = {}) {
  const issued = new Map(); // token -> site
  const seen = []; // { site, path, authorization }
  const expireOnce = new Set();
  let counter = 0;

  // ---- Giả lập quy trình tạo NB: lấy số kiosk, tiếp đón, chỉ định, thu tạm ứng ----
  const state = {
    delayMs: 0,
    expireNextToken: false,
    revokedTokens: new Set(),
    patientCalls: [],
    loginCalls: [], // site của mỗi request đăng nhập
    dots: new Map(), // nbDotDieuTriId -> { site, tenNb, ngaySinh, gioiTinh, maBh, doiTuong }
    orders: [],
    deposits: [],
    usedCards: new Set(),
    nextId: 1000,
    receptionCount: 0,
    /** Thứ tự (1-based) các lần gọi tiếp đón sẽ bị trả lỗi. */
    failReceptionAt: new Set(),
    /** Giờ máy chủ SAKURA nhanh hơn máy chạy ứng dụng bao nhiêu ms (header Date + kiểm tra thời gian chỉ định). */
    serverClockAheadMs: 0,
  };
  const serverNow = () => Date.now() + state.serverClockAheadMs;
  const parseLocal = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : NaN;
  };

  function handlePatientApi(site, path, data, reply) {
    if (path === '/api/his/v1/nb-lay-so-tiep-don') {
      if (!/^\d{4}-\d{2}-\d{2} 00:00:00$/.test(data.ngaySinh || '')) return reply(200, { code: 400, message: 'ngaySinh sai định dạng' });
      return reply(200, { code: 0, data: { stt: ++state.nextId } });
    }
    if (path === '/api/his/v1/nb-dot-dieu-tri') {
      if (!/^\d{2}\/\d{2}\/\d{4} 00:00:00$/.test(data.ngaySinh || '')) return reply(200, { code: 400, message: 'ngaySinh sai định dạng' });
      if (![1, 2].includes(data.gioiTinh)) return reply(200, { code: 400, message: 'gioiTinh không hợp lệ' });
      state.receptionCount++;
      if (data.quayTiepDonId === 999 || state.failReceptionAt.has(state.receptionCount)) {
        return reply(200, { code: 2001, message: 'Quầy tiếp đón không hợp lệ' });
      }
      let card = null;
      if (data.doiTuong === 2) {
        card = data.nbTheBaoHiem?.maThe;
        if (!card || card !== data.soBaoHiemXaHoi) return reply(200, { code: 400, message: 'Thiếu thẻ BHYT' });
        if (state.usedCards.has(card)) return reply(200, { code: 3001, message: 'Mã thẻ đã tồn tại' });
        state.usedCards.add(card);
      }
      const id = ++state.nextId;
      state.dots.set(id, {
        site,
        tenNb: data.tenNb,
        ngaySinh: data.ngaySinh,
        gioiTinh: data.gioiTinh,
        maBh: card,
        doiTuong: data.doiTuong,
        vaoVien: Math.floor(serverNow() / 1000) * 1000,
      });
      return reply(200, {
        code: 0,
        data: { id, maHoSo: `HS${id}`, maNb: `NB${id}`, nbThongTinId: id + 5000, nbTheBaoHiem: card ? { id: id + 9000 } : null },
      });
    }
    if (path === '/api/his/v1/nb-dv-kham') {
      const item = Array.isArray(data) ? data[0] : null;
      const dot = state.dots.get(Number(item?.nbDotDieuTriId));
      if (!dot || dot.site !== site) return reply(200, { code: 404, message: 'Không tìm thấy đợt điều trị' });
      if (item.nbDvKyThuat?.phongThucHienId === 999) return reply(500, { code: 500, message: 'Lỗi máy chủ khi chỉ định' });
      // Như SAKURA thật: phòng không gán cho dịch vụ → HTTP 200, code 0, lỗi nằm trong từng bản ghi, không có id.
      if (item.nbDvKyThuat?.phongThucHienId === 96) {
        return reply(200, {
          code: 0,
          data: [{ code: 7812, message: 'Khám tim không được thực hiện ở phòng KHU B_Lầu 1 Phòng 21', nbDotDieuTriId: dot.id, nbDichVu: { phieuThuId: null } }],
        });
      }
      // Như SAKURA thật (mã 7628): thời gian thực hiện phải >= thời gian vào viện (theo giờ máy chủ).
      if (parseLocal(item.nbDichVu?.thoiGianThucHien) < dot.vaoVien) {
        return reply(200, { code: 0, data: [{ code: 7628, message: 'Thời gian thực hiện DV phải lớn hơn thời gian vào viện, vào khoa.' }] });
      }
      const id = ++state.nextId;
      state.orders.push({ dotId: Number(item.nbDotDieuTriId), id });
      return reply(200, { code: 0, data: [{ id, nbDichVu: { id: id + 1, tongTien: 200000 }, nbDvKyThuat: { phongThucHienId: 113, stt: 1 } }] });
    }
    if (path === '/api/his/v1/nb-tam-ung') {
      const dot = state.dots.get(data.nbDotDieuTriId);
      if (typeof data.nbDotDieuTriId !== 'number' || !dot || dot.site !== site) {
        return reply(200, { code: 404, message: 'Không tìm thấy đợt điều trị' });
      }
      const id = ++state.nextId;
      state.deposits.push({ dotId: data.nbDotDieuTriId, amount: data.tongTien, id });
      const trangThai = data.caLamViecId === 999 ? 20 : 40;
      return reply(200, { code: 0, data: { id, soPhieu: `TU${id}`, soPhieuToanVien: `TV${id}`, trangThai } });
    }
    return reply(404, { code: 404 });
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock');
    const match = url.pathname.match(/^\/(s1|s2)(\/.*)$/);
    if (!match) {
      res.writeHead(404).end();
      return;
    }
    const [, site, path] = match;
    let body = '';
    req.on('data', (c) => {
      body += c;
    });
    req.on('end', () => {
      if (req.method === 'POST' && path === '/api/his/v1/auth/login') {
        let data = {};
        try {
          data = JSON.parse(body);
        } catch {
          /* ignore */
        }
        state.loginCalls.push(site);
        const acc = MOCK_ACCOUNTS[site];
        res.setHeader('Content-Type', 'application/json');
        if (req.headers['accept-language'] !== 'vi') {
          res.end(JSON.stringify({ code: 400, message: 'Thiếu Accept-Language' }));
          return;
        }
        if (data.taiKhoan === acc.username && data.matKhau === md5(acc.password)) {
          const token = `tok-${site}-${++counter}`;
          issued.set(token, site);
          res.end(JSON.stringify({ code: 0, data: { access_token: token } }));
        } else {
          res.end(JSON.stringify({ code: 1001, message: 'Tài khoản hoặc mật khẩu không đúng' }));
        }
        return;
      }

      if (req.method === 'POST' && PATIENT_PATHS.includes(path)) {
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        const reply = (status, obj) => {
          const send = () =>
            res
              .writeHead(status, { 'Content-Type': 'application/json', Date: new Date(serverNow()).toUTCString() })
              .end(JSON.stringify(obj));
          if (state.delayMs) setTimeout(send, state.delayMs);
          else send();
        };
        if (issued.get(token) !== site || state.revokedTokens.has(token)) {
          reply(401, { code: 401, message: 'Unauthorized' });
          return;
        }
        if (state.expireNextToken) {
          state.expireNextToken = false;
          state.revokedTokens.add(token);
          reply(401, { code: 401, message: 'Token hết hạn' });
          return;
        }
        let data;
        try {
          data = JSON.parse(body);
        } catch {
          reply(400, { code: 400, message: 'Body không phải JSON' });
          return;
        }
        state.patientCalls.push({ site, path, token, body: data });
        handlePatientApi(site, path, data, reply);
        return;
      }

      // API JSON thông thường (ngoài /files/): trả lại URL thô để kiểm tra cách ghép đường dẫn.
      if (req.method === 'GET' && path.startsWith('/api/') && !path.startsWith('/api/his/v1/files/')) {
        const token = (req.headers.authorization || '').replace(/^Bearer /, '');
        if (issued.get(token) !== site) {
          res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"code":401,"message":"Unauthorized"}');
          return;
        }
        if (path === '/api/his/v1/demo/thuoc') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({
              code: 0,
              n: {
                ds: [
                  { maHoatChat: '40.537', tenThuoc: 'Thuốc A', chiTiet: { maHoatChat: 'CT-1', soLuong: 2 } },
                  { maHoatChat: '40.112', tenThuoc: 'Thuốc B', chiTiet: { maHoatChat: 'CT-2', soLuong: 5 } },
                ],
                tongTien: 1250000,
              },
            }),
          );
          return;
        }
        const rawPath = req.url.slice(site.length + 1);
        res
          .writeHead(200, { 'Content-Type': 'application/json' })
          .end(`{"code":0,"data":{"site":"${site}","rawUrl":${JSON.stringify(rawPath)},"thuTu":{"2":"b","1":"a","z":0}}}`);
        return;
      }

      if (req.method !== 'GET' || !path.startsWith('/api/his/v1/files/')) {
        res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"code":404}');
        return;
      }
      const auth = req.headers.authorization || '';
      const token = auth.replace(/^Bearer /, '');
      seen.push({ site, path: path + url.search, authorization: auth });
      if (issued.get(token) !== site) {
        res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"code":401,"message":"Unauthorized"}');
        return;
      }
      const file = path.slice('/api/his/v1/files/'.length);
      const json = (status, obj) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(obj));

      switch (true) {
        case file === 'json':
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(SAMPLE_JSON_TEXT);
          break;
        case file.startsWith('dl-bao-cao/') && file.endsWith('.gz'):
          res.writeHead(200, { 'Content-Type': 'application/gzip' }).end(zlib.gzipSync(SAMPLE_JSON_TEXT));
          break;
        case file === 'double.gz':
          res
            .writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'gzip' })
            .end(zlib.gzipSync(zlib.gzipSync(SAMPLE_JSON_TEXT)));
          break;
        case file === 'text.gz':
          res.writeHead(200, { 'Content-Type': 'application/gzip' }).end(zlib.gzipSync('Dong 1\nDong 2'));
          break;
        case file === 'corrupt.gz': {
          const gz = zlib.gzipSync(SAMPLE_JSON_TEXT.repeat(50));
          res.writeHead(200, { 'Content-Type': 'application/gzip' }).end(gz.subarray(0, Math.floor(gz.length / 2)));
          break;
        }
        case file === 'text.txt':
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Xin chào, đây là text.');
          break;
        case file === 'invalid.json':
          res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"a": 1,');
          break;
        case file === 'empty':
          res.writeHead(200, { 'Content-Type': 'application/json' }).end();
          break;
        case file === 'big':
          res.writeHead(200, { 'Content-Type': 'text/plain' }).end('x'.repeat(300000));
          break;
        case file === 'slow':
          setTimeout(() => json(200, { ok: true }), 3000);
          break;
        case file === 'expire-once':
          if (!expireOnce.has(site)) {
            expireOnce.add(site);
            json(401, { code: 401, message: 'Token hết hạn' });
          } else json(200, { ok: true, site });
          break;
        case file === 'redirect-out':
          res.writeHead(302, { Location: 'http://example.com/steal' }).end();
          break;
        case file === 'redirect-in':
          res.writeHead(302, { Location: `/${site}/api/his/v1/files/json` }).end();
          break;
        case file === 'whoami':
          json(200, { site, query: Object.fromEntries(url.searchParams) });
          break;
        case /^status\/\d{3}$/.test(file): {
          const code = Number(file.split('/')[1]);
          json(code, { code, message: `Lỗi ${code}` });
          break;
        }
        default:
          json(404, { code: 404, message: 'Không tìm thấy file' });
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(listenPort, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        seen,
        issued,
        patient: state,
        close: () =>
          new Promise((r) => {
            server.close(r);
            server.closeAllConnections();
          }),
      });
    });
  });
}
