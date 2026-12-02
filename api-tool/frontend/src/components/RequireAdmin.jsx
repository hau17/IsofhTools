import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.jsx';
import Spinner from './Spinner.jsx';

/** Chặn route quản trị ở frontend. Backend vẫn kiểm tra quyền ở mọi API quản trị. */
export default function RequireAdmin({ children }) {
  const { isAdmin, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Spinner block />;
  if (!isAdmin) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}
