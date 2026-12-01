import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { DOC_TYPE_LABELS, documentPath, universityPath } from '@uniwiki/shared';
import { qs } from '../api.js';
import { useAuth } from '../app-state.jsx';
import { useApi, useDocumentTitle } from '../hooks.js';
import { formatCount, timeAgo } from '../format.js';
import { Author, ErrorState, Loading, Pagination, Patch, themeStyle } from '../components/ui.jsx';

export function UniversityPage() {
  const { univ } = useParams();
  const [params, setParams] = useSearchParams();
  const type = params.get('type') === 'PROFESSOR' ? 'PROFESSOR' : 'GENERAL';
  const sort = params.get('sort') === 'title' ? 'title' : 'recent';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { user } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');

  const university = useApi(`/api/universities/${encodeURIComponent(univ)}`);
  const list = useApi(`/api/universities/${encodeURIComponent(univ)}/documents${qs({ type, sort, page })}`);
  useDocumentTitle(university.data?.name);

  if (university.error) return <ErrorState error={university.error} />;
  if (university.loading && !university.data) return <Loading />;
  const u = university.data;
  const pattern = u.theme.pattern !== 'none' ? `pattern-${u.theme.pattern}` : '';
  const setParam = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next);
  };

  return (
    <div style={themeStyle(u)}>
      <section className={`univ-band ${pattern}`}>
        <div className="container univ-band__inner">
          <Patch university={u} size="large" />
          <div>
            <h1>{u.name}</h1>
            {u.tagline && <p>{u.tagline}</p>}
            <form
              className="univ-band__search"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}&u=${encodeURIComponent(u.slug)}`);
              }}
            >
              <label className="visually-hidden" htmlFor="univ-q">
                {u.name} 문서 검색
              </label>
              <input id="univ-q" className="input" type="search" placeholder={`${u.shortName ?? u.name} 문서 검색`} value={q} onChange={(e) => setQ(e.target.value)} />
              <button className="btn" type="submit">
                검색
              </button>
            </form>
          </div>
        </div>
      </section>

      <div className="container">
        <div className="toolbar">
          <div className="tabs" role="tablist" aria-label="문서 종류">
            {['GENERAL', 'PROFESSOR'].map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={type === value}
                onClick={() => setParam({ type: value === 'GENERAL' ? null : value, page: null })}
              >
                {DOC_TYPE_LABELS[value]} {formatCount(value === 'GENERAL' ? u.counts.general : u.counts.professor)}
              </button>
            ))}
          </div>
          <div className="btn-row">
            <label className="visually-hidden" htmlFor="sort">
              정렬
            </label>
            <select id="sort" className="select" style={{ width: 'auto' }} value={sort} onChange={(e) => setParam({ sort: e.target.value === 'recent' ? null : e.target.value, page: null })}>
              <option value="recent">최근 수정순</option>
              <option value="title">가나다순</option>
            </select>
            {u.viewer.isMember ? (
              <Link className="btn btn--primary" to={`${universityPath(u.slug)}/new${type === 'PROFESSOR' ? '?type=PROFESSOR' : ''}`}>
                새 문서 만들기
              </Link>
            ) : null}
          </div>
        </div>

        {!u.viewer.isMember && (
          <p className="notice" style={{ margin: '12px 0 16px' }}>
            {user ? (
              <>
                {u.name} 학생이라면 학생 인증을 마치고 문서를 만들거나 고칠 수 있어요. <Link to={`/account/verify?u=${u.id}`}>학생 인증하기</Link>
              </>
            ) : (
              <>
                {u.name} 학생이라면 로그인하고 학생 인증을 마치면 문서를 쓸 수 있어요.{' '}
                <Link to={`/login?returnTo=${encodeURIComponent(universityPath(u.slug))}`}>로그인</Link>
              </>
            )}
          </p>
        )}

        {list.loading && !list.data && <Loading />}
        {list.error && <p className="notice notice--error">{list.error.message}</p>}
        {list.data && list.data.items.length === 0 && (
          <div className="empty">
            <p>아직 {DOC_TYPE_LABELS[type]}가 없습니다.</p>
            {u.viewer.isMember && (
              <Link className="btn btn--primary" to={`${universityPath(u.slug)}/new${type === 'PROFESSOR' ? '?type=PROFESSOR' : ''}`}>
                첫 문서 만들기
              </Link>
            )}
          </div>
        )}
        {list.data && list.data.items.length > 0 && (
          <>
            <ul className="doc-list">
              {list.data.items.map((doc) => (
                <li key={doc.id} className="doc-list__item">
                  <h2 className="doc-list__title">
                    <Link to={documentPath(u.slug, doc.title)}>{doc.title}</Link>
                  </h2>
                  <span className="doc-list__aside">r{doc.revisionNumber}</span>
                  <p className="doc-list__meta">
                    <span>{timeAgo(doc.updatedAt)} 수정</span>
                    <Author author={doc.lastEditor} />
                  </p>
                </li>
              ))}
            </ul>
            <Pagination page={page} hasNext={list.data.hasNext} onChange={(next) => setParam({ page: next === 1 ? null : String(next) })} />
          </>
        )}
      </div>
    </div>
  );
}
