import { AppError } from '../utils/AppError.js';

/**
 * Bắt buộc session hiện tại thuộc về một Admin đang hoạt động.
 * Trạng thái Admin được kiểm tra lại từ database ở mỗi request (trong findValidSession),
 * nên Admin bị khóa sẽ mất quyền ngay lập tức.
 */
export function requireAdmin(req, res, next) {
  const admin = req.session?.admin;
  if (!admin) {
    return next(AppError.unauthorized('Bạn cần đăng nhập với quyền Admin.', 'ADMIN_REQUIRED'));
  }
  if (!admin.isActive) {
    return next(AppError.forbidden('Tài khoản Admin đã bị khóa.', 'ADMIN_LOCKED'));
  }
  next();
}
