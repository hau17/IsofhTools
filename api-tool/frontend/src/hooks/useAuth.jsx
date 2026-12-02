import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onUnauthorized, setCsrfToken } from '../services/apiClient.js';
import { authService } from '../services/index.js';

const AuthContext = createContext(null);

/** Trạng thái đăng nhập lấy từ backend (/api/auth/me). Không lưu thông tin xác thực ở trình duyệt. */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const applySession = useCallback((data) => {
    setCsrfToken(data?.csrfToken);
    setUser(data?.authenticated ? data.user : null);
  }, []);

  const refresh = useCallback(async () => {
    try {
      applySession(await authService.me());
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    refresh();
    onUnauthorized(() => refresh());
  }, [refresh]);

  const login = useCallback(
    async (username, password) => {
      const data = await authService.login(username, password);
      applySession(data);
      return data.user;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      applySession(await authService.logout());
    } catch {
      await refresh();
    }
  }, [applySession, refresh]);

  const value = useMemo(
    () => ({ user, isAdmin: !!user, loading, login, logout, refresh }),
    [user, loading, login, logout, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth phải dùng bên trong AuthProvider');
  return ctx;
}
