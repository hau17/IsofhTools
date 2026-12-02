/**
 * Lỗi nghiệp vụ có mã HTTP và mã lỗi ổn định để frontend hiển thị thông báo phù hợp.
 * `message` luôn là thông báo an toàn để trả cho người dùng.
 */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }

  static badRequest(message, code = 'BAD_REQUEST', details) {
    return new AppError(400, code, message, details);
  }

  static unauthorized(message = 'Bạn cần đăng nhập để thực hiện thao tác này.', code = 'UNAUTHORIZED') {
    return new AppError(401, code, message);
  }

  static forbidden(message = 'Bạn không có quyền thực hiện thao tác này.', code = 'FORBIDDEN') {
    return new AppError(403, code, message);
  }

  static notFound(message = 'Không tìm thấy dữ liệu.', code = 'NOT_FOUND') {
    return new AppError(404, code, message);
  }

  static conflict(message, code = 'CONFLICT') {
    return new AppError(409, code, message);
  }

  static tooMany(message, code = 'TOO_MANY_REQUESTS') {
    return new AppError(429, code, message);
  }
}
