import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth, useToast } from '../app-state.jsx';
import { useScrollTopOnNavigate } from '../hooks.js';

function HeaderSearch() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <form
      className="header-search"
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <label className="visually-hidden" htmlFor="header-q">
        전체 대학 문서 검색
      </label>
      <input id="header-q" type="search" placeholder="문서 검색" value={q} onChange={(e) => setQ(e.target.value)} />
    </form>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  useScrollTopOnNavigate();
  const onHome = location.pathname === '/';
  const loginHref = `/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`;

  return (
    <>
      <a className="skip-link" href="#main">
        본문으로 건너뛰기
      </a>
      <header className="site-header">
        <div className="container site-header__inner">
          <Link to="/" className="wordmark">
            UniWiki
          </Link>
          {!onHome && <HeaderSearch />}
          <nav className="header-nav" aria-label="계정">
            {user?.isAdmin && (
              <Link to="/admin" className="is-admin">
                운영
              </Link>
            )}
            {user ? (
              <>
                <Link to="/account">{user.nickname}</Link>
                <button
                  type="button"
                  onClick={async () => {
                    await logout();
                    toast('로그아웃했습니다.');
                    navigate('/');
                  }}
                >
                  로그아웃
                </button>
              </>
            ) : (
              location.pathname !== '/login' && <Link to={loginHref}>로그인</Link>
            )}
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="container site-footer__inner">
          <Link to="/help/markdown">문서 작성법</Link>
          <Link to="/policy">운영정책</Link>
          <Link to="/terms">이용약관</Link>
          <Link to="/privacy">
            <strong>개인정보처리방침</strong>
          </Link>
          <Link to="/licenses">오픈소스 라이선스</Link>
          <p>UniWiki는 학생들이 함께 쓰는 위키입니다. 문서 내용은 작성자 개인의 의견일 수 있으며 학교의 공식 입장이 아닙니다.</p>
        </div>
      </footer>
    </>
  );
}
