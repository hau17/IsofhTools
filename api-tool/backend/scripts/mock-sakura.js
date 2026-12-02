/**
 * Chạy máy chủ giả lập API SAKURA để thử ứng dụng khi không có VPN.
 *   npm run mock:sakura            (cổng mặc định 4100, đổi bằng MOCK_PORT)
 * Cần đặt ALLOW_LOOPBACK_SITES=true trong .env để site trỏ được tới 127.0.0.1.
 */
import { MOCK_ACCOUNTS, startMockSakura } from '../test/helpers/mock-sakura.js';

const port = Number(process.env.MOCK_PORT || 4100);
const mock = await startMockSakura({ port });
// Độ trễ giả lập cho các API tạo NB để quan sát tiến độ trên giao diện.
mock.patient.delayMs = Number(process.env.MOCK_DELAY_MS || 300);

console.log(`Mock SAKURA đang chạy tại ${mock.baseUrl}`);
for (const [prefix, acc] of Object.entries(MOCK_ACCOUNTS)) {
  console.log(`  Site "${prefix}": Base URL ${mock.baseUrl}/${prefix} — tài khoản API ${acc.username} / ${acc.password}`);
}
console.log('Tạo NB test: tiếp đón / chỉ định / tạm ứng được giả lập (độ trễ MOCK_DELAY_MS, mặc định 300 ms).');
console.log('URL mẫu: dl-bao-cao/2026-12-01/b91f1fcd-c239-4ab2-9bb4-8ea6c890bd8c.gz, json, text.txt, corrupt.gz, status/404, slow, big');
