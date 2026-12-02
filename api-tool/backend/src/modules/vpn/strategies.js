import { execFile } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

/**
 * Các chiến lược kiểm tra VPN. Mỗi chiến lược trả về:
 *   { reachable: boolean | null, latencyMs, detail }
 * reachable = null nghĩa là không xác định được.
 */

/** Gửi HTTP GET tới endpoint nội bộ. Bất kỳ phản hồi HTTP nào (kể cả 401/404) = mạng nội bộ truy cập được. */
export function httpProbe(url, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    let target;
    try {
      target = new URL(url);
    } catch {
      resolve({ reachable: null, latencyMs: 0, detail: 'VPN_CHECK_URL không hợp lệ.' });
      return;
    }
    const lib = target.protocol === 'https:' ? https : http;
    const req = lib.request(
      target,
      { method: 'GET', timeout: timeoutMs, headers: { 'User-Agent': 'api-tool-vpn-check' } },
      (res) => {
        res.resume();
        resolve({ reachable: true, latencyMs: Date.now() - started, detail: `HTTP ${res.statusCode}` });
      },
    );
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', (err) => {
      // Lỗi chứng chỉ TLS vẫn chứng tỏ đã tới được máy chủ nội bộ.
      if (/CERT|SSL|TLS/i.test(err.code || '')) {
        resolve({ reachable: true, latencyMs: Date.now() - started, detail: `TLS: ${err.code}` });
        return;
      }
      resolve({ reachable: false, latencyMs: Date.now() - started, detail: err.code || err.message });
    });
    req.end();
  });
}

/** Mở kết nối TCP tới host:port. */
export function tcpProbe(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host, port: Number(port) });
    const done = (reachable, detail) => {
      socket.destroy();
      resolve({ reachable, latencyMs: Date.now() - started, detail });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true, `TCP ${host}:${port} OK`));
    socket.once('timeout', () => done(false, 'ETIMEDOUT'));
    socket.once('error', (err) => done(false, err.code || err.message));
  });
}

export function hostPortFromUrl(url) {
  const u = new URL(url);
  const port = u.port || (u.protocol === 'https:' ? 443 : 80);
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port };
}

/** Kiểm tra tiến trình OpenVPN trên Windows qua `tasklist`. Hệ điều hành khác → không xác định. */
export function openVpnProcessCheck(processNames, timeoutMs) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ running: null, detail: 'Chỉ hỗ trợ kiểm tra tiến trình trên Windows.' });
      return;
    }
    execFile('tasklist', ['/FO', 'CSV', '/NH'], { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve({ running: null, detail: 'Không đọc được danh sách tiến trình.' });
        return;
      }
      const wanted = processNames.map((n) => n.toLowerCase());
      const found = new Set();
      for (const line of stdout.split(/\r?\n/)) {
        const name = line.split('","')[0]?.replace(/^"/, '').toLowerCase();
        if (name && wanted.includes(name)) found.add(name);
      }
      resolve({
        running: found.size > 0,
        processes: [...found],
        detail: found.size ? `Đang chạy: ${[...found].join(', ')}` : 'Không thấy tiến trình OpenVPN.',
      });
    });
  });
}
