import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useToast } from '../../components/Toast.jsx';
import { useAuth } from '../../hooks/useAuth.jsx';

export default function LoginPage() {
  const { login, isAdmin, loading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!loading && isAdmin) return <Navigate to="/admin" replace />;

  const onSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Vui lòng nhập tên đăng nhập và mật khẩu.');
      return;
    }
    setBusy(true);
    try {
      const user = await login(username.trim(), password);
      setPassword('');
      toast.success(`Đăng nhập thành công. Xin chào ${user.displayName || user.username}!`);
      navigate(location.state?.from || '/admin', { replace: true });
    } catch (err) {
      setPassword('');
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page page-narrow">
      <form className="card login-card" onSubmit={onSubmit} noValidate>
        <h1>Đăng nhập Admin</h1>
        <p className="muted">Chỉ cần đăng nhập khi quản trị hệ thống. Chức năng GET API dùng được ở chế độ khách.</p>
        {error && <div className="alert alert-error">{error}</div>}
        <label className="field">
          <span>Tên đăng nhập</span>
          <input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={50} />
        </label>
        <label className="field">
          <span>Mật khẩu</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={256}
          />
        </label>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Đang đăng nhập...' : 'Đăng nhập'}
        </button>
        <Link to="/get-api" className="link-muted">
          ← Tiếp tục dùng GET API ở chế độ khách
        </Link>
      </form>
    </div>
  );
}
