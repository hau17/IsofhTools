import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useToast } from '../components/Toast.jsx';
import { MODULES } from '../config/modules.js';
import { useAuth } from '../hooks/useAuth.jsx';

export default function MainLayout() {
  const { user, isAdmin, logout, loading } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const handleLogout = async () => {
    await logout();
    toast.success('Đã đăng xuất. Bạn vẫn có thể tiếp tục sử dụng GET API.');
    navigate('/');
  };

  const navClass = ({ isActive }) => `nav-link${isActive ? ' active' : ''}`;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="brand">
            <span className="brand-logo">{'</>'}</span>
            <span>API Tool</span>
          </NavLink>
          <nav className="nav">
            <NavLink to="/" end className={navClass}>
              Trang chủ
            </NavLink>
            {MODULES.filter((m) => !m.adminOnly || isAdmin).map((m) => (
              <NavLink key={m.key} to={m.path} className={navClass}>
                {m.title}
              </NavLink>
            ))}
            {isAdmin && (
              <NavLink to="/admin" className={navClass}>
                Admin
              </NavLink>
            )}
          </nav>
          <div className="nav-right">
            {loading ? null : isAdmin ? (
              <>
                <span className="user-chip" title={user.username}>
                  <span className="avatar">{(user.displayName || user.username).charAt(0).toUpperCase()}</span>
                  {user.displayName || user.username}
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout}>
                  Đăng xuất
                </button>
              </>
            ) : (
              <NavLink to="/login" className="btn btn-primary btn-sm">
                Đăng nhập
              </NavLink>
            )}
          </div>
        </div>
      </header>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
