/**
 * Trạng thái sống của các lượt ĐANG CHẠY — chỉ trong bộ nhớ, mỗi runId một đối tượng riêng.
 * Tiến độ từng bước, bộ đếm thành công/thất bại, cờ hủy được giữ ở đây để không phải ghi
 * database liên tục. Database chỉ nhận các điểm mốc (bắt đầu NB, tạo được NB trên SAKURA,
 * kết thúc NB, kết thúc lượt). Mất tiến trình → lượt được đánh dấu "bị gián đoạn" từ dữ liệu đã lưu.
 */
const live = new Map();

export const liveRuns = {
  start(runId) {
    const state = {
      successCount: 0,
      failCount: 0,
      current: null, // { seq, tenNb, steps: { [stepKey]: 'running' | 'success' } }
      cancelRequested: false,
      takenIdentities: new Set(),
      writeErrors: 0,
    };
    live.set(runId, state);
    return state;
  },

  get(runId) {
    return live.get(runId) || null;
  },

  requestCancel(runId) {
    const state = live.get(runId);
    if (!state) return false;
    state.cancelRequested = true;
    return true;
  },

  end(runId) {
    live.delete(runId);
  },

  clear() {
    live.clear();
  },
};
