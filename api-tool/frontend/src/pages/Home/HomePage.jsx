import { Link } from 'react-router-dom';
import { MODULES } from '../../config/modules.js';
import { useAuth } from '../../hooks/useAuth.jsx';

export default function HomePage() {
  const { isAdmin, user } = useAuth();
  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Công cụ API nội bộ</h1>
          <p className="muted">
            {isAdmin
              ? `Xin chào ${user.displayName || user.username}. Bạn đang ở chế độ Admin.`
              : 'Chế độ khách — sử dụng các chức năng mà không cần đăng nhập.'}
          </p>
        </div>
      </div>

      <div className="module-grid">
        {MODULES.filter((m) => !m.adminOnly || isAdmin).map((m) => (
          <Link key={m.key} to={m.path} className="module-card">
            <span className="module-icon">{m.icon}</span>
            <div>
              <h3>{m.title}</h3>
              <p>{m.description}</p>
            </div>
          </Link>
        ))}
        {isAdmin && (
          <Link to="/admin" className="module-card module-card-admin">
            <span className="module-icon">⚙</span>
            <div>
              <h3>Quản trị</h3>
              <p>Quản lý site, site mặc định, tài khoản Admin.</p>
            </div>
          </Link>
        )}
      </div>
    </div>
  );
}
