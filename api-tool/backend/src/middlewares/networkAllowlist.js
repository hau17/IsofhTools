import ipaddr from 'ipaddr.js';
import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';

function parseCidrs(cidrs) {
  return cidrs.map((c) => {
    try {
      return ipaddr.parseCIDR(c);
    } catch {
      throw new Error(`ALLOWED_CLIENT_CIDRS chứa giá trị không hợp lệ: ${c}`);
    }
  });
}

function normalize(ip) {
  const addr = ipaddr.parse(ip);
  return addr.kind() === 'ipv6' && addr.isIPv4MappedAddress() ? addr.toIPv4Address() : addr;
}

/**
 * Chỉ cho phép client trong các dải IP nội bộ/VPN đã cấu hình truy cập ứng dụng.
 * Đây là lớp bảo vệ bổ sung — vẫn cần cấu hình firewall và HOST phù hợp.
 */
export function networkAllowlist(cidrs = config.server.allowedClientCidrs) {
  const ranges = parseCidrs(cidrs);
  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress;
    try {
      const addr = normalize(ip);
      const allowed = ranges.some(([range, bits]) => addr.kind() === range.kind() && addr.match(range, bits));
      if (allowed) return next();
    } catch {
      /* IP không parse được → từ chối */
    }
    logger.warn('Từ chối truy cập từ IP ngoài danh sách cho phép', { ip });
    res.status(403).json({ error: { code: 'NETWORK_FORBIDDEN', message: 'Truy cập bị từ chối.' } });
  };
}
