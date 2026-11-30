import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { DOC_TYPE_LABELS, documentPath } from '@uniwiki/shared';
import { qs } from '../api.js';
import { useApi, useDocumentTitle } from '../hooks.js';
import { timeAgo } from '../format.js';
import { Loading, Pagination } from '../components/ui.jsx';

function Highlight({ text, words }) {
  const usable = words.filter((w) => w.length > 0);
  if (!usable.length) return text;
  const escaped = usable.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'gi'));
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark className="search-hit" key={i}>
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const scope = params.get('u') ?? '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [input, setInput] = useState(q);
  const [scopeInput, setScopeInput] = useState(scope);
  const universities = useApi('/api/universities');
  const results = useApi(q.trim() ? `/api/search${qs({ q, university: scope, page })}` : null);
  useDocumentTitle(q ? `"${q}" 검색` : '검색');
  useEffect(() => {
    setInput(q);
    setScopeInput(scope);
  }, [q, scope]);
  const words = q.trim().split(/\s+/).filter(Boolean);
  const scopeName = universities.data?.items.find((u) => u.slug === scope)?.name;

  return (
    <div className="container">
      <div className="page-head">
        <h1>검색</h1>
      </div>
      <form
        className="btn-row"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          const next = {};
          if (input.trim()) next.q = input.trim();
          if (scopeInput) next.u = scopeInput;
          setParams(next);
        }}
      >
        <label className="visually-hidden" htmlFor="search-q">
          검색어
        </label>
        <input id="search-q" className="input" style={{ flex: '1 1 260px' }} type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="검색어" />
        <label className="visually-hidden" htmlFor="search-scope">
          검색할 대학
        </label>
        <select id="search-scope" className="select" style={{ flex: '0 1 220px' }} value={scopeInput} onChange={(e) => setScopeInput(e.target.value)}>
          <option value="">모든 대학</option>
          {universities.data?.items.map((u) => (
            <option key={u.id} value={u.slug}>
              {u.name}
            </option>
          ))}
        </select>
        <button className="btn btn--primary" type="submit">
          검색
        </button>
      </form>

      <section style={{ marginTop: 24 }} aria-live="polite">
        {!q.trim() && <p className="field__hint">제목과 본문에서 찾습니다. 여러 단어를 넣으면 모두 들어간 문서를 찾아요.</p>}
        {results.loading && <Loading label="찾는 중…" />}
        {results.error && <p className="notice notice--error">{results.error.message}</p>}
        {results.data && (
          <>
            <p className="field__hint" style={{ marginBottom: 12 }}>
              {scopeName ? `${scopeName}에서 ` : '모든 대학에서 '}"{q}" 검색 결과
            </p>
            {results.data.items.length === 0 ? (
              <div className="empty">
                <p>"{q}"이(가) 들어간 공개 문서가 없습니다.</p>
                <p className="field__hint">다른 낱말로 찾아보거나, 대학 범위를 넓혀 보세요.</p>
              </div>
            ) : (
              <ul className="doc-list">
                {results.data.items.map((item) => (
                  <li key={item.id} className="doc-list__item">
                    <h2 className="doc-list__title">
                      <Link to={documentPath(item.university.slug, item.title)}>
                        <Highlight text={item.title} words={words} />
                      </Link>
                    </h2>
                    <span className="doc-list__aside">{timeAgo(item.updatedAt)}</span>
                    <p className="doc-list__meta">
                      <span>{item.university.name}</span>
                      {item.type === 'PROFESSOR' && <span className="badge">{DOC_TYPE_LABELS.PROFESSOR}</span>}
                    </p>
                    {item.snippet && (
                      <p className="doc-list__snippet">
                        <Highlight text={item.snippet} words={words} />
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <Pagination
              page={page}
              hasNext={results.data.hasNext}
              onChange={(next) => setParams({ q, ...(scope ? { u: scope } : {}), ...(next > 1 ? { page: String(next) } : {}) })}
            />
          </>
        )}
      </section>
    </div>
  );
}
