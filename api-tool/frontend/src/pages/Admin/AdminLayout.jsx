import { NavLink, Outlet } from 'react-router-dom';

const TABS = [
  { to: 'sites', label: 'Quản lý Site' },
  { to: 'accounts', label: 'Quản lý tài khoản' },
  { to: 'test-patient-settings', label: 'Cấu hình NB test' },
];

export default function AdminLayout() {
  return (
    <div className="page page-wide">
      <div className="page-header">
        <div>
          <h1>Quản trị</h1>
          <p className="muted">Cấu hình site và tài khoản Admin. Mọi thao tác đều được kiểm tra quyền ở backend.</p>
        </div>
      </div>
      <div className="tabs">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} className={({ isActive }) => `tab${isActive ? ' active' : ''}`}>
            {t.label}
          </NavLink>
        ))}
      </div>
      <Outlet />
    </div>
  );
}
