import { createApp } from './app.js';
import { assertRuntimeConfig, config } from './config/index.js';
import { closeDatabase, initDatabase } from './database/index.js';
import { adminsRepository } from './modules/admins/admins.repository.js';
import { cleanupExpiredSessions } from './modules/auth/session.service.js';
import { cleanupHistory, reconcileStaleRuns, recoverRuns } from './modules/test-patients/test-patients.service.js';
import { logger } from './utils/logger.js';

function start() {
  try {
    assertRuntimeConfig();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  initDatabase();
  if (adminsRepository.count() === 0) {
    logger.warn('Chưa có tài khoản Admin. Chạy "npm run seed:admin" trong thư mục backend để tạo Admin đầu tiên.');
  }

  cleanupExpiredSessions();
  recoverRuns();
  const runHistoryMaintenance = () => {
    try {
      reconcileStaleRuns();
    } catch (err) {
      logger.error('Lỗi đối soát lượt NB test', { error: err });
    }
    cleanupHistory().catch((err) => logger.error('Lỗi dọn lịch sử tạo NB test', { error: err }));
  };
  runHistoryMaintenance();
  const cleanupTimer = setInterval(() => {
    try {
      cleanupExpiredSessions();
    } catch (err) {
      logger.error('Lỗi dọn session hết hạn', { error: err });
    }
    runHistoryMaintenance();
  }, 5 * 60 * 1000);
  cleanupTimer.unref();

  const app = createApp();
  const server = app.listen(config.server.port, config.server.host, () => {
    logger.info(`API Tool đang chạy tại http://${config.server.host}:${config.server.port}`, {
      env: config.env,
      vpnMode: config.vpn.mode,
    });
    if (!['127.0.0.1', 'localhost', '::1'].includes(config.server.host)) {
      logger.warn('Ứng dụng đang lắng nghe trên mạng. Đảm bảo chỉ mở trong mạng nội bộ/VPN và đã cấu hình firewall.');
    }
  });

  const shutdown = (signal) => {
    logger.info(`Nhận tín hiệu ${signal}, đang dừng...`);
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start();
