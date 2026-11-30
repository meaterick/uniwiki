// 로그인 상태와 알림(토스트)
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';

const AuthContext = createContext(null);
const ToastContext = createContext(() => {});

export function AppStateProvider({ children }) {
  const [state, setState] = useState({ loading: true, user: null, loginMethods: { google: false, dev: false } });
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    try {
      const data = await api.get('/api/auth/me');
      setState({ loading: false, user: data.user, loginMethods: data.loginMethods });
      return data.user;
    } catch {
      setState((prev) => ({ ...prev, loading: false }));
      return null;
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    await api.post('/api/auth/logout', {});
    setState((prev) => ({ ...prev, user: null }));
  }, []);

  const toast = useCallback((message) => {
    const id = ++seq.current;
    setToasts((list) => [...list, { id, message }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 4200);
  }, []);

  const auth = useMemo(() => ({ ...state, refresh, logout }), [state, refresh, logout]);

  return (
    <AuthContext.Provider value={auth}>
      <ToastContext.Provider value={toast}>
        {children}
        <div className="toast-region" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div className="toast" key={t.id}>
              {t.message}
            </div>
          ))}
        </div>
      </ToastContext.Provider>
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
export const useToast = () => useContext(ToastContext);

/** 이 대학의 승인 회원인지 */
export function membershipFor(user, universityId) {
  return user?.memberships?.find((m) => m.universityId === universityId) ?? null;
}
