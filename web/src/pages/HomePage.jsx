import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { universityPath } from '@uniwiki/shared';
import { useApi, useDocumentTitle } from '../hooks.js';
import { formatCount } from '../format.js';
import { Loading, Patch } from '../components/ui.jsx';

export function HomePage() {
  useDocumentTitle('대학 생활 위키');
  const navigate = useNavigate();
  const { data, error, loading } = useApi('/api/universities');
  const [q, setQ] = useState('');
  const [scope, setScope] = useState('');
  const universities = data?.items ?? [];

  return (
    <>
      <section className="board-hero">
        <div className="container">
          <h1>학교생활에 필요한 정보, 그 학교 학생들이 직접 씁니다</h1>
          <p>
            도서관 운영 시간부터 학식, 교수님 수업 방식까지. 대학마다 문서가 따로 있고, 학생 인증을 마친 그 학교 학생만
            고칠 수 있어요.
          </p>
          <form
            className="hero-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              if (!q.trim()) return;
              navigate(`/search?q=${encodeURIComponent(q.trim())}${scope ? `&u=${encodeURIComponent(scope)}` : ''}`);
            }}
          >
            <label className="visually-hidden" htmlFor="home-q">
              검색어
            </label>
            <input
              id="home-q"
              className="input"
              type="search"
              placeholder="예: 열람실 좌석 예약"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <label className="visually-hidden" htmlFor="home-scope">
              검색할 대학
            </label>
            <select id="home-scope" className="select" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="">모든 대학</option>
              {universities.map((u) => (
                <option key={u.id} value={u.slug}>
                  {u.name}
                </option>
              ))}
            </select>
            <button className="btn" type="submit">
              검색
            </button>
          </form>
        </div>
      </section>

      <section className="container section" aria-labelledby="universities-title">
        <h2 className="section-title" id="universities-title">
          대학 고르기
        </h2>
        <p className="section-lead">대학을 고르면 그 학교 학생들이 정리한 문서를 볼 수 있어요.</p>
        {loading && <Loading />}
        {error && <p className="notice notice--error">{error.message}</p>}
        {!loading && !error && universities.length === 0 && (
          <div className="empty">아직 등록된 대학이 없습니다. 운영자가 대학 목록을 넣으면 여기에 나타납니다.</div>
        )}
        <ul className="patch-wall">
          {universities.map((u) => (
            <li key={u.id}>
              <Link to={universityPath(u.slug)}>
                <Patch university={u} />
                <span className="patch-wall__name">{u.name}</span>
                <span className="patch-wall__count">문서 {formatCount(u.documentCount)}개</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
