import http from 'node:http';
import https from 'node:https';
import axios from 'axios';
import { config } from '../config/index.js';
import { safeLookup } from '../utils/urlSafety.js';

const agentOptions = { keepAlive: true, maxSockets: 20, lookup: safeLookup };

/**
 * HTTP client dùng để gọi API của site:
 *  - Không tự follow redirect (tránh bị chuyển hướng ra ngoài allowlist).
 *  - Không dùng proxy từ biến môi trường.
 *  - Không tự giải nén (decompress: false) — việc giải nén do response.processor xử lý,
 *    nhờ đó biết chính xác dữ liệu đã/ chưa giải nén và tránh giải nén hai lần.
 *  - Nhận dữ liệu dạng Buffer, giới hạn dung lượng.
 *  - Kiểm tra IP đích sau khi phân giải DNS.
 */
export const siteHttpClient = axios.create({
  httpAgent: new http.Agent(agentOptions),
  httpsAgent: new https.Agent(agentOptions),
  proxy: false,
  maxRedirects: 0,
  decompress: false,
  responseType: 'arraybuffer',
  maxContentLength: config.getApi.maxResponseBytes,
  maxBodyLength: 1024 * 1024,
  validateStatus: () => true,
  transitional: { clarifyTimeoutError: true },
});

export function isTimeoutError(err) {
  return err?.code === 'ETIMEDOUT' || err?.code === 'ECONNABORTED' || /timeout/i.test(err?.message || '');
}

export function isTooLargeError(err) {
  return /maxContentLength/i.test(err?.message || '');
}

/** Ánh xạ lỗi mạng sang thông báo tiếng Việt thân thiện (không chứa dữ liệu nhạy cảm). */
export function describeNetworkError(err) {
  const code = err?.code || err?.cause?.code;
  switch (code) {
    case 'ECONNREFUSED':
      return 'Máy chủ từ chối kết nối (ECONNREFUSED). Kiểm tra lại Base URL hoặc dịch vụ của site.';
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'Không phân giải được tên miền của site. Kiểm tra VPN hoặc DNS nội bộ.';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Không thể truy cập mạng của site. Kiểm tra kết nối VPN.';
    case 'ECONNRESET':
      return 'Kết nối bị ngắt đột ngột bởi máy chủ.';
    case 'EBLOCKEDHOST':
      return 'Địa chỉ đích bị chặn bởi chính sách bảo mật.';
    case 'CERT_HAS_EXPIRED':
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return 'Chứng chỉ HTTPS của site không hợp lệ hoặc không được tin cậy.';
    default:
      if (isTimeoutError(err)) return 'Hết thời gian chờ phản hồi từ máy chủ.';
      return 'Không thể kết nối tới máy chủ của site.';
  }
}
