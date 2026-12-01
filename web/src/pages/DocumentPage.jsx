import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { DOC_TYPE_LABELS, documentPath, universityPath } from '@uniwiki/shared';
import { useAuth } from '../app-state.jsx';
import { useApi, useDocumentTitle } from '../hooks.js';
import { formatDateTime, timeAgo } from '../format.js';
import { MarkdownView, TableOfContents, useRenderedMarkdown } from '../components/MarkdownView.jsx';
import { ReportDialog } from '../components/ReportDialog.jsx';
import { Author, ErrorState, Loading, UniversityStrip, themeStyle } from '../components/ui.jsx';

function MissingDocument({ univ, title }) {
  const { user } = useAuth();
  const location = useLocation();
  const university = useApi(`/api/universities/${encodeURIComponent(univ)}`);
  useDocumentTitle(title);
  if (university.error) return <ErrorState error={university.error} />;
  if (!university.data) return <Loading />;
  const u = university.data;
  return (
    <div style={themeStyle(u)}>
      <UniversityStrip university={u} />
      <div className="container">
        <div className="sheet" style={{ marginTop: 28 }}>
          <h1 className="doc-title">{title}</h1>
          <div className="empty" style={{ marginTop: 20 }}>
            <p>{u.name}에 아직 이 문서가 없습니다.</p>
            {u.viewer.isMember ? (
              <Link className="btn btn--primary" to={`${universityPath(u.slug)}/new?title=${encodeURIComponent(title)}`}>
                이 제목으로 문서 만들기
              </Link>
            ) : user ? (
              <p>
                {u.name} 학생 인증을 마치면 이 문서를 만들 수 있어요. <Link to={`/account/verify?u=${u.id}`}>학생 인증하기</Link>
              </p>
            ) : (
              <p>
                <Link to={`/login?returnTo=${encodeURIComponent(location.pathname)}`}>로그인</Link>하고 학생 인증을 마치면 이 문서를 만들
                수 있어요.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function DocumentPage() {
  const { univ, title } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const [reportOpen, setReportOpen] = useState(false);
  const { data: doc, error, loading } = useApi(`/api/universities/${encodeURIComponent(univ)}/documents/by-title/${encodeURIComponent(title)}`);
  const rendered = useRenderedMarkdown(doc?.revision?.markdown ?? '', doc?.university.slug);
  useDocumentTitle(doc ? `${doc.title} - ${doc.university.name}` : title);

  if (error?.status === 404) return <MissingDocument univ={univ} title={title} />;
  if (error) return <ErrorState error={error} />;
  if (loading || !doc) return <Loading />;

  const base = documentPath(doc.university.slug, doc.title);
  const pending = doc.ownPendingRevision;

  return (
    <div style={themeStyle(doc.university)}>
      <UniversityStrip university={doc.university} />
      <div className="container doc-layout">
        <article className="sheet" aria-labelledby="doc-title">
          <header className="doc-header">
            {doc.type === 'PROFESSOR' && <span className="doc-type">{DOC_TYPE_LABELS.PROFESSOR}</span>}
            <h1 className="doc-title" id="doc-title">
              {doc.title}
            </h1>
            {doc.revision && (
              <p className="doc-meta">
                <span title={formatDateTime(doc.revision.createdAt)}>{timeAgo(doc.revision.createdAt)} 수정</span>
                <span>
                  마지막 편집 <Author author={doc.revision.author} />
                </span>
                <Link to={`${base}/history`}>r{doc.revision.number}</Link>
                {doc.status === 'HIDDEN' && <span className="badge badge--danger">운영자 숨김</span>}
              </p>
            )}
          </header>

          {pending && (
            <div className="notice" role="status" style={{ marginBottom: 24 }}>
              <p>
                <strong>회원님이 저장한 r{pending.number}은 회원님만 볼 수 있어요.</strong> 욕설 필터에 걸린 표현이 있어 공개하지 않았습니다.
                {doc.revision ? ' 다른 사람에게는 아래 공개본이 보입니다.' : ' 고쳐서 다시 저장하면 공개됩니다.'}
              </p>
              <Link className="btn btn--small" to={`${base}/edit?from=${pending.id}`}>
                r{pending.number} 고쳐서 다시 저장하기
              </Link>
            </div>
          )}

          {doc.revision ? (
            <MarkdownView rendered={rendered} />
          ) : (
            <p className="field__hint">아직 공개된 내용이 없습니다.</p>
          )}
        </article>

        <aside className="doc-aside" aria-label="문서 도구">
          <div className="aside-box">
            <div className="aside-actions">
              {doc.viewer.canEdit && (
                <Link className="btn btn--primary" to={`${base}/edit`}>
                  편집
                </Link>
              )}
              <Link className="btn" to={`${base}/history`}>
                수정 이력
              </Link>
              {doc.viewer.canReport && (
                <button className="btn btn--quiet" type="button" onClick={() => setReportOpen(true)}>
                  신고
                </button>
              )}
            </div>
            {!doc.viewer.canEdit && (
              <p className="field__hint" style={{ marginTop: 12 }}>
                {user ? (
                  <>
                    {doc.university.name} 학생 인증을 마치면 편집할 수 있어요.{' '}
                    <Link to={`/account/verify?u=${doc.university.id}`}>학생 인증하기</Link>
                  </>
                ) : (
                  <>
                    <Link to={`/login?returnTo=${encodeURIComponent(location.pathname)}`}>로그인</Link>하고 {doc.university.name} 학생 인증을 마치면 편집할 수
                    있어요.
                  </>
                )}
              </p>
            )}
          </div>
          <TableOfContents headings={rendered.headings} />
        </aside>
      </div>
      {doc.revision && (
        <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} documentId={doc.id} revision={doc.revision} />
      )}
    </div>
  );
}
