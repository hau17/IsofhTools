import { config } from '../../config/index.js';
import { hostPortFromUrl, httpProbe, openVpnProcessCheck, tcpProbe } from './strategies.js';

export const VPN_STATUS = Object.freeze({ CONNECTED: 'connected', DISCONNECTED: 'disconnected', UNKNOWN: 'unknown' });

const cache = new Map();

function result(status, method, message, extra = {}) {
  return { status, method, message, checkedAt: new Date().toISOString(), ...extra };
}

/** Kiểm tra khả năng truy cập mạng nội bộ: ưu tiên VPN_CHECK_URL, nếu không có thì dùng Base URL của site. */
async function reachabilityCheck(site, mode) {
  const { checkUrl, timeoutMs } = config.vpn;
  const target = checkUrl || site?.base_url;
  if (!target) {
    return { reachable: null, method: 'none', detail: 'Chưa cấu hình VPN_CHECK_URL và chưa chọn site.' };
  }
  const source = checkUrl ? 'VPN_CHECK_URL' : 'site';
  if (mode === 'tcp' || !checkUrl) {
    const { host, port } = hostPortFromUrl(target);
    return { ...(await tcpProbe(host, port, timeoutMs)), method: `tcp:${source}` };
  }
  return { ...(await httpProbe(target, timeoutMs)), method: `http:${source}` };
}

async function runCheck(site) {
  const { mode, processNames, timeoutMs } = config.vpn;

  if (mode === 'disabled') {
    return result(VPN_STATUS.UNKNOWN, 'disabled', 'Kiểm tra VPN đang tắt (VPN_CHECK_MODE=disabled).');
  }

  if (mode === 'process') {
    const proc = await openVpnProcessCheck(processNames, timeoutMs);
    if (proc.running === null) return result(VPN_STATUS.UNKNOWN, 'process', proc.detail);
    return proc.running
      ? result(VPN_STATUS.CONNECTED, 'process', 'Tiến trình OpenVPN đang chạy.', { detail: proc.detail })
      : result(VPN_STATUS.DISCONNECTED, 'process', 'Chưa kết nối VPN: không thấy tiến trình OpenVPN đang chạy.');
  }

  const [reach, proc] = await Promise.all([
    reachabilityCheck(site, mode),
    mode === 'http+process' ? openVpnProcessCheck(processNames, timeoutMs) : Promise.resolve(null),
  ]);
  const extra = { latencyMs: reach.latencyMs, detail: reach.detail, ...(proc ? { openvpnProcess: proc.running } : {}) };

  if (reach.reachable === true) {
    return result(VPN_STATUS.CONNECTED, reach.method, 'Đã kết nối mạng nội bộ qua VPN.', extra);
  }
  if (reach.reachable === false) {
    let message = 'Chưa kết nối VPN: không truy cập được endpoint nội bộ. Vui lòng kiểm tra OpenVPN.';
    if (proc?.running === false) message = 'Chưa kết nối VPN: OpenVPN chưa chạy. Vui lòng mở OpenVPN và kết nối.';
    if (proc?.running === true) {
      message = 'OpenVPN đang chạy nhưng không truy cập được mạng nội bộ. Kiểm tra lại kết nối/ cấu hình VPN.';
    }
    return result(VPN_STATUS.DISCONNECTED, reach.method, message, extra);
  }
  return result(VPN_STATUS.UNKNOWN, reach.method, reach.detail, extra);
}

/**
 * Lấy trạng thái VPN (có cache ngắn hạn). `force` = bỏ qua cache.
 * Module tách riêng để có thể thay chiến lược kiểm tra mà không ảnh hưởng phần khác.
 */
export async function getVpnStatus({ site = null, force = false } = {}) {
  const key = config.vpn.checkUrl ? 'global' : `site:${site?.id ?? 'none'}`;
  const cached = cache.get(key);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.value;

  const value = await runCheck(site);
  // Chỉ cache trạng thái "đã kết nối" để khi người dùng vừa bật VPN có thể thử lại ngay.
  if (value.status === VPN_STATUS.CONNECTED && config.vpn.cacheSeconds > 0) {
    cache.set(key, { value, expiresAt: Date.now() + config.vpn.cacheSeconds * 1000 });
  } else {
    cache.delete(key);
  }
  return value;
}

export function clearVpnCache() {
  cache.clear();
}
