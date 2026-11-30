import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { api } from './api.js';

/** GET 요청 상태: { data, error, loading, reload } */
export function useApi(url, { enabled = true } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: Boolean(url && enabled) });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!url || !enabled) {
      setState({ data: null, error: null, loading: false });
      return undefined;
    }
    const controller = new AbortController();
    setState((prev) => ({ data: prev.data, error: null, loading: true }));
    api
      .get(url, { signal: controller.signal })
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => {
        if (error.name !== 'AbortError') setState({ data: null, error, loading: false });
      });
    return () => controller.abort();
  }, [url, enabled, version]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { ...state, reload };
}

export function useDocumentTitle(title) {
  useEffect(() => {
    if (title) document.title = `${title} | UniWiki`;
  }, [title]);
}

export function useDebounced(value, delay = 150) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

/** 화면 이동 시 맨 위로(앵커 이동은 제외) */
export function useScrollTopOnNavigate() {
  const location = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!location.hash) window.scrollTo(0, 0);
  }, [location.pathname, location.hash]);
}

/** 브라우저 저장소 접근(사생활 보호 모드 등에서 실패해도 화면은 동작) */
export const storage = {
  get(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 저장 실패는 무시한다(임시 저장 편의 기능)
    }
  },
  remove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // 무시
    }
  },
};
