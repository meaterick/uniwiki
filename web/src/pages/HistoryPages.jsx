// 수정 이력 · 과거 버전 보기 · 버전 비교 · 복원
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { documentPath } from '@uniwiki/shared';
import { api } from '../api.js';
import { useToast } from '../app-state.jsx';
import { useApi, useDocumentTitle } from '../hooks.js';
import { formatCount, formatDateTime } from '../format.js';
import { MarkdownView } from '../components/MarkdownView.jsx';
import { DiffView } from '../components/DiffView.jsx';
import { Author, Dialog, ErrorState, Loading, Pagination, UniversityStrip, themeStyle } from '../components/ui.jsx';

function useDocumentByTitle() {
  const { univ, title } = useParams();
  return useApi(`/api/universities/${encodeURIComponent(univ)}/documents/by-title/${encodeURIComponent(title)}`);
}

export function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const toast = useToast();
  const docRequest = useDocumentByTitle();
  const doc = docRequest.data;
  const history = useApi(doc ? `/api/documents/${doc.id}/revisions?page=${page}` : null);
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoreError, setRestoreError] = useState(null);
  const [busy, setBusy] = useState(false);
  useDocumentTitle(doc ? `${doc.title} 수정 이력` : '수정 이력');

  if (docRequest.error) return <ErrorState error={docRequest.error} />;
  if (history.error) return <ErrorState error={history.error} />;
  if (!doc || !history.data) return <Loading />;
  const path = documentPath(doc.university.slug, doc.title);
  const items = history.data.items;
  const canRestore = history.data.document.viewer.canRestore;

  async function restore() {
    setBusy(true);
    setRestoreError(null);
    try {
      const result = await api.post(`/api/documents/${doc.id}/restore`, {
        revisionId: restoreTarget.id,
        expectedPublicRevisionId: history.data.document.publicRevisionId ?? null,
      });
      toast(
        result.visibility === 'PUBLIC'
          ? `r${restoreTarget.number} 내용으로 되돌려 r${result.revisionNumber}을 저장했습니다.`
          : `r${result.revisionNumber}을 저장했지만 욕설 필터에 걸려 회원님만 볼 수 있어요.`,
      );
      setRestoreTarget(null);
      docRequest.reload();
      history.reload();
    } catch (error) {
      setRestoreError(error.code === 'REVISION_CONFLICT' ? '그 사이 문서가 바뀌었습니다. 이력을 새로 불러온 뒤 다시 시도해 주세요.' : error.message);
      if (error.code === 'REVISION_CONFLICT') history.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={themeStyle(doc.university)}>
      <UniversityStrip university={doc.university} />
      <div className="container">
        <div className="page-head">
          <h1>{doc.title} 수정 이력</h1>
          <p>
            모든 버전은 처음부터 보관됩니다. 되돌리기는 이전 버전의 내용을 새 버전으로 저장합니다. <Link to={path}>문서로 돌아가기</Link>
          </p>
        </div>
        <table className="rev-table">
          <thead>
            <tr>
              <th scope="col">버전</th>
              <th scope="col">저장 시각</th>
              <th scope="col">작성자</th>
              <th scope="col">편집 요약</th>
              <th scope="col">글자 수</th>
              <th scope="col">
                <span className="visually-hidden">동작</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((rev, index) => {
              const previous = items[index + 1];
              return (
                <tr key={rev.id} className={rev.isCurrent ? 'rev-current' : undefined}>
                  <td className="num">
                    <Link to={`${path}/r/${rev.id}`}>r{rev.number}</Link>{' '}
                    {rev.isCurrent && <span className="badge badge--ok">현재 공개본</span>}
                    {rev.visibility === 'AUTHOR_ONLY' && <span className="badge badge--warn">나만 보기</span>}
                    {rev.isHidden && <span className="badge badge--danger">숨김</span>}
                  </td>
                  <td className="num">{formatDateTime(rev.createdAt)}</td>
                  <td>
                    <Author author={rev.author} />
                  </td>
                  <td>
                    {rev.summary}
                    {rev.restoredFromNumber && <span className="field__hint"> (r{rev.restoredFromNumber}에서 되돌림)</span>}
                  </td>
                  <td className="num">{formatCount(rev.charCount)}</td>
                  <td>
                    <div className="btn-row">
                      {previous && (
                        <Link className="btn btn--small btn--quiet" to={`${path}/r/${rev.id}?compare=${previous.id}`}>
                          이전과 비교
                        </Link>
                      )}
                      {canRestore && !rev.isCurrent && rev.visibility !== 'AUTHOR_ONLY' && !rev.isHidden && (
                        <button className="btn btn--small" type="button" onClick={() => setRestoreTarget(rev)}>
                          이 버전으로 되돌리기
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pagination page={page} hasNext={history.data.hasNext} onChange={(next) => setParams(next === 1 ? {} : { page: String(next) })} />
      </div>

      <Dialog open={Boolean(restoreTarget)} onClose={() => setRestoreTarget(null)} labelledBy="restore-title">
        {restoreTarget && (
          <>
            <h2 id="restore-title">r{restoreTarget.number}으로 되돌릴까요?</h2>
            <p>r{restoreTarget.number}의 내용이 새 버전으로 저장됩니다. 지금까지의 이력은 그대로 남습니다.</p>
            {restoreError && (
              <p className="notice notice--error" style={{ marginTop: 12 }}>
                {restoreError}
              </p>
            )}
            <div className="btn-row" style={{ marginTop: 20 }}>
              <button className="btn btn--primary" type="button" onClick={restore} disabled={busy}>
                {busy ? '되돌리는 중…' : '되돌리기'}
              </button>
              <button className="btn btn--quiet" type="button" onClick={() => setRestoreTarget(null)}>
                취소
              </button>
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}

export function RevisionPage() {
  const { revisionId } = useParams();
  const [params] = useSearchParams();
  const compareId = params.get('compare');
  const docRequest = useDocumentByTitle();
  const doc = docRequest.data;
  const revision = useApi(doc ? `/api/documents/${doc.id}/revisions/${revisionId}` : null);
  const other = useApi(doc && compareId ? `/api/documents/${doc.id}/revisions/${compareId}` : null);
  const [view, setView] = useState(compareId ? 'diff' : 'rendered');
  useDocumentTitle(doc && revision.data ? `${doc.title} r${revision.data.revision.number}` : '과거 버전');

  if (docRequest.error) return <ErrorState error={docRequest.error} />;
  if (revision.error) return <ErrorState error={revision.error} />;
  if (!doc || !revision.data) return <Loading />;
  const rev = revision.data.revision;
  const path = documentPath(doc.university.slug, doc.title);

  return (
    <div style={themeStyle(doc.university)}>
      <UniversityStrip university={doc.university} />
      <div className="container">
        <div className="page-head">
          <h1>
            {doc.title} r{rev.number}
          </h1>
          <p>
            {formatDateTime(rev.createdAt)} 저장, <Author author={rev.author} />
            {rev.summary ? `, "${rev.summary}"` : ''}
          </p>
        </div>
        {!rev.isCurrent && (
          <p className="notice" style={{ marginBottom: 16 }}>
            과거 버전을 보고 있습니다. {doc.revision ? <Link to={path}>현재 공개본(r{doc.revision.number}) 보기</Link> : null}{' '}
            <Link to={`${path}/history`}>수정 이력</Link>
          </p>
        )}
        <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>
          <button type="button" role="tab" aria-selected={view === 'rendered'} onClick={() => setView('rendered')}>
            보기
          </button>
          <button type="button" role="tab" aria-selected={view === 'source'} onClick={() => setView('source')}>
            원문
          </button>
          {compareId && (
            <button type="button" role="tab" aria-selected={view === 'diff'} onClick={() => setView('diff')}>
              비교
            </button>
          )}
        </div>
        <div className="sheet">
          {view === 'rendered' && <MarkdownView markdown={rev.markdown} universitySlug={doc.university.slug} />}
          {view === 'source' && <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'var(--font-mono)' }}>{rev.markdown}</pre>}
          {view === 'diff' &&
            (other.error ? (
              <p className="notice notice--error">{other.error.message}</p>
            ) : other.data ? (
              <DiffView oldText={other.data.revision.markdown} newText={rev.markdown} oldLabel={`r${other.data.revision.number}`} newLabel={`r${rev.number}`} />
            ) : (
              <Loading />
            ))}
        </div>
      </div>
    </div>
  );
}
