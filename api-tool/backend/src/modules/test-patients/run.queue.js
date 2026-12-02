import { logger } from '../../utils/logger.js';
import { getSetting } from '../settings/settings.service.js';

/**
 * Hàng đợi lượt chạy trong tiến trình backend.
 * - Mỗi lượt là một job độc lập (theo runId), có ngữ cảnh riêng — không có biến dùng chung.
 * - Giới hạn số lượt chạy đồng thời theo cấu hình Admin (đọc lại mỗi lần điều phối).
 * - Lượt vượt giới hạn chờ theo thứ tự tạo; khi một lượt kết thúc, lượt kế tiếp được bắt đầu.
 * Trạng thái bền vững nằm trong SQLite (test_patient_runs) nên tải lại trang vẫn xem được.
 */
class RunQueue {
  constructor() {
    this.pending = [];
    this.active = new Map();
    this.worker = null;
    this.idleResolvers = [];
  }

  setWorker(worker) {
    this.worker = worker;
  }

  limit() {
    return getSetting('testPatients.maxConcurrentRuns');
  }

  enqueue(runId) {
    if (this.pending.includes(runId) || this.active.has(runId)) return;
    this.pending.push(runId);
    this.pump();
  }

  /** Bỏ lượt khỏi hàng đợi (chỉ khi chưa chạy). */
  remove(runId) {
    const idx = this.pending.indexOf(runId);
    if (idx === -1) return false;
    this.pending.splice(idx, 1);
    return true;
  }

  position(runId) {
    const idx = this.pending.indexOf(runId);
    return idx === -1 ? null : idx + 1;
  }

  isActive(runId) {
    return this.active.has(runId);
  }

  pump() {
    if (!this.worker) return;
    const limit = this.limit();
    while (this.active.size < limit && this.pending.length) {
      const runId = this.pending.shift();
      const task = Promise.resolve()
        .then(() => this.worker(runId))
        .catch((err) => logger.error('Lượt tạo NB test lỗi không mong muốn', { runId, error: err }))
        .finally(() => {
          this.active.delete(runId);
          this.pump();
          if (!this.active.size && !this.pending.length) {
            for (const resolve of this.idleResolvers.splice(0)) resolve();
          }
        });
      this.active.set(runId, task);
    }
  }

  stats() {
    return { running: this.active.size, queued: this.pending.length, limit: this.limit() };
  }

  /** Chờ đến khi không còn lượt nào (dùng cho test và khi tắt server). */
  whenIdle() {
    if (!this.active.size && !this.pending.length) return Promise.resolve();
    return new Promise((resolve) => this.idleResolvers.push(resolve));
  }

  reset() {
    this.pending = [];
    this.active.clear();
  }
}

export const runQueue = new RunQueue();
