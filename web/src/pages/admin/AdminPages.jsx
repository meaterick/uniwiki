// 운영자 화면: 가입 심사, 증빙 삭제 현황, 신고 검토와 조치
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router';
import {
  EVIDENCE_TYPE_LABELS,
  MEMBER_TYPES,
  MEMBER_TYPE_LABELS,
  MODERATION_ACTION_LABELS,
  REJECT_REASONS,
  REJECT_REASON_LABELS,
  REPORT_REASON_LABELS,
  VERIFICATION_STATUS_LABELS,
  documentPath,
} from '@uniwiki/shared';
import { api, qs } from '../../api.js';
import { useAuth, useToast } from '../../app-state.jsx';
import { useApi, useDocumentTitle } from '../../hooks.js';
import { formatBytes, formatDateTime, timeAgo } from '../../format.js';
import { MarkdownView } from '../../components/MarkdownView.jsx';
import { DiffView } from '../../components/DiffView.jsx';
import { ErrorState, FieldError, Loading, MemberBadge, Pagination } from '../../components/ui.jsx';
import { SettingsForm } from '../../components/SettingsForm.jsx';

function RequireAdmin({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!user) return <Navigate to={`/login?returnTo=${encodeURIComponent(location.pathname)}`} replace />;
  if (!user.isAdmin) return <ErrorState error={{ message: '운영자만 볼 수 있는 화면입니다.' }} />;
  return children;
}

function AdminShell({ title, children }) {
  useDocumentTitle(`운영 · ${title}`);
  return (
    <RequireAdmin>
      <div className="container">
        <nav className="tabs" aria-label="운영 메뉴" style={{ marginTop: 20 }}>
          <Link to="/admin">요약</Link>
          <Link to="/admin/verifications">가입 심사</Link>
          <Link to="/admin/reviews">신고 검토</Link>
          <Link to="/admin/evidence">증빙 삭제 현황</Link>
          <Link to="/admin/settings">설정</Link>
        </nav>
        <div className="page-head">
          <h1>{title}</h1>
        </div>
        {children}
      </div>
    </RequireAdmin>
  );
}

function StatusTabs({ value, options, onChange }) {
  return (
    <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>
      {options.map(([key, label]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function AdminHome() {
  const summary = useApi('/api/admin/summary');
  return (
    <AdminShell title="운영 요약">
      {summary.loading && <Loading />}
      {summary.data && (
        <div className="stat-row">
          <Link to="/admin/verifications" className={summary.data.pendingVerifications ? 'is-alert' : ''}>
            <strong>{summary.data.pendingVerifications}</strong>
            심사 대기 중인 학생 인증
          </Link>
          <Link to="/admin/reviews" className={summary.data.urgentReviews ? 'is-alert' : ''}>
            <strong>{summary.data.openReviews}</strong>
            열린 신고 검토 (긴급 {summary.data.urgentReviews})
          </Link>
          <Link to="/admin/evidence" className={summary.data.failedEvidenceDeletions ? 'is-alert' : ''}>
            <strong>{summary.data.failedEvidenceDeletions}</strong>
            증빙 삭제 실패(재시도 중)
          </Link>
        </div>
      )}
      <div className="notice" style={{ marginTop: 20 }}>
        <p>미심사 증빙은 제출 14일 뒤 자동 만료·삭제됩니다. 대기 목록은 오래된 신청부터 보여 줍니다.</p>
      </div>
      {summary.data?.release && (
        <p className="field__hint" style={{ marginTop: 12 }}>
          배포된 버전 {String(summary.data.release.sha).slice(0, 7)} ({formatDateTime(summary.data.release.deployedAt)}). main 브랜치에 병합되고 테스트를
          통과하면 서버가 몇 분 안에 자동으로 새 버전을 배포합니다.
        </p>
      )}
    </AdminShell>
  );
}

export function AdminVerifications() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'PENDING';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const list = useApi(`/api/admin/verifications${qs({ status, page })}`);
  return (
    <AdminShell title="가입 심사">
      <StatusTabs
        value={status}
        options={['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'].map((s) => [s, VERIFICATION_STATUS_LABELS[s]])}
        onChange={(next) => setParams({ status: next })}
      />
      {list.loading && <Loading />}
      {list.data?.items.length === 0 && <div className="empty">해당하는 신청이 없습니다.</div>}
      {list.data?.items.length > 0 && (
        <ul className="doc-list">
          {list.data.items.map((item) => (
            <li key={item.id} className="doc-list__item">
              <h2 className="doc-list__title">
                <Link to={`/admin/verifications/${item.id}`}>
                  {item.applicantName} · {item.university.name}
                </Link>
              </h2>
              <span className="doc-list__aside">{status === 'PENDING' ? `${timeAgo(item.createdAt)} 신청` : formatDateTime(item.decidedAt)}</span>
              <p className="doc-list__meta">
                <span>{item.nickname}</span>
                <span>{MEMBER_TYPE_LABELS[item.memberType]}</span>
                <span>{EVIDENCE_TYPE_LABELS[item.evidenceType]}</span>
                {status === 'PENDING' && <span>만료 {formatDateTime(item.expiresAt)}</span>}
                {item.evidenceDeletionStatus && <span>원본 {item.evidenceDeletionStatus}</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {list.data && <Pagination page={page} hasNext={list.data.hasNext} onChange={(next) => setParams({ status, page: String(next) })} />}
    </AdminShell>
  );
}

function EvidenceViewer({ requestId, mime }) {
  const [url, setUrl] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let objectUrl = null;
    let cancelled = false;
    api
      .blob(`/api/admin/verifications/${requestId}/evidence`)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [requestId]);
  if (error) return <p className="notice notice--error">{error}</p>;
  if (!url) return <Loading label="증빙을 여는 중…" />;
  return mime === 'application/pdf' ? (
    <iframe className="evidence-frame" src={url} title="증빙 문서" />
  ) : (
    <div className="evidence-frame" style={{ minHeight: 0, padding: 8 }}>
      <img src={url} alt="제출한 증빙" />
    </div>
  );
}

export function AdminVerificationDetail() {
  const { id } = useParams();
  const toast = useToast();
  const detail = useApi(`/api/admin/verifications/${id}`);
  const [form, setForm] = useState({ decision: 'APPROVE', nameMatch: false, universityMatch: false, memberType: '', rejectReasonCode: '', rejectReasonText: '' });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  if (detail.error) return <AdminShell title="가입 심사"><p className="notice notice--error">{detail.error.message}</p></AdminShell>;
  if (!detail.data) return <AdminShell title="가입 심사"><Loading /></AdminShell>;
  const r = detail.data;
  const set = (name, value) => setForm((prev) => ({ ...prev, [name]: value }));

  async function decide(event) {
    event.preventDefault();
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const body =
        form.decision === 'APPROVE'
          ? { decision: 'APPROVE', nameMatch: form.nameMatch, universityMatch: form.universityMatch, memberType: form.memberType || r.memberType }
          : { decision: 'REJECT', nameMatch: form.nameMatch, universityMatch: form.universityMatch, rejectReasonCode: form.rejectReasonCode, rejectReasonText: form.rejectReasonText };
      const result = await api.post(`/api/admin/verifications/${r.id}/decisions`, body);
      toast(
        `${result.status === 'APPROVED' ? '승인' : '반려'}했습니다. 증빙 원본 ${result.evidenceDeletion.status === 'DELETED' ? '삭제 완료' : '삭제 실패 — 자동으로 다시 시도합니다'}.`,
      );
      detail.reload();
    } catch (error) {
      if (error.code === 'VALIDATION_ERROR') setErrors(error.fields);
      else setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminShell title={`인증 신청 #${r.id}`}>
      <div className="grid-2">
        <section className="sheet stack">
          <dl className="kv">
            <dt>상태</dt>
            <dd>{VERIFICATION_STATUS_LABELS[r.status]}</dd>
            <dt>신청 이름</dt>
            <dd>{r.applicantName}</dd>
            <dt>신청 대학</dt>
            <dd>{r.university.name}</dd>
            <dt>신청 신분</dt>
            <dd>{MEMBER_TYPE_LABELS[r.memberType]}</dd>
            <dt>증빙 종류</dt>
            <dd>
              {EVIDENCE_TYPE_LABELS[r.evidenceType]} ({r.evidenceMime}, {formatBytes(r.evidenceSize)})
            </dd>
            <dt>신청 시각</dt>
            <dd>{formatDateTime(r.createdAt)}</dd>
            <dt>회원</dt>
            <dd>
              {r.user.nickname} ({r.user.email})
            </dd>
            <dt>기존 소속</dt>
            <dd>
              {r.user.memberships.length
                ? r.user.memberships.map((m) => (
                    <span key={m.slug} style={{ marginRight: 8 }}>
                      {m.name} <MemberBadge type={m.memberType} />
                    </span>
                  ))
                : '없음'}
            </dd>
            {r.user.otherRequests.length > 0 && (
              <>
                <dt>다른 신청</dt>
                <dd>
                  {r.user.otherRequests
                    .map((o) => `#${o.id} ${o.universityName} ${VERIFICATION_STATUS_LABELS[o.status]}${o.rejectReasonCode ? `(${REJECT_REASON_LABELS[o.rejectReasonCode]})` : ''}`)
                    .join(', ')}
                </dd>
              </>
            )}
            {r.status !== 'PENDING' && (
              <>
                <dt>처리</dt>
                <dd>
                  {formatDateTime(r.decidedAt)} {r.decidedBy ?? '자동'}
                  {r.nameMatch !== null && ` / 이름 ${r.nameMatch ? '일치' : '불일치'}, 대학 ${r.universityMatch ? '일치' : '불일치'}`}
                </dd>
                <dt>증빙 원본</dt>
                <dd>
                  {r.evidenceDeletion
                    ? `${r.evidenceDeletion.status}${r.evidenceDeletion.lastError ? ` — ${r.evidenceDeletion.lastError}` : ''} (시도 ${r.evidenceDeletion.attempts}회)`
                    : '—'}
                </dd>
              </>
            )}
          </dl>
        </section>
        <section className="stack">
          {r.status === 'PENDING' ? (
            <>
              <EvidenceViewer requestId={r.id} mime={r.evidenceMime} />
              <form className="sheet" onSubmit={decide} noValidate>
                <h2 className="section-title">심사</h2>
                <p className="field__hint" style={{ marginBottom: 12 }}>
                  증빙의 이름이 &lsquo;{r.applicantName}&rsquo;, 대학이 &lsquo;{r.university.name}&rsquo;인지 확인하세요. 결정하면 원본은 바로 삭제됩니다.
                </p>
                <label className="checkbox">
                  <input type="checkbox" checked={form.nameMatch} onChange={(e) => set('nameMatch', e.target.checked)} />
                  <span>이름이 일치합니다</span>
                </label>
                <label className="checkbox">
                  <input type="checkbox" checked={form.universityMatch} onChange={(e) => set('universityMatch', e.target.checked)} />
                  <span>대학이 일치합니다</span>
                </label>
                <div className="radio-list" style={{ gridTemplateColumns: '1fr 1fr', margin: '12px 0' }}>
                  <label>
                    <input type="radio" name="decision" checked={form.decision === 'APPROVE'} onChange={() => set('decision', 'APPROVE')} /> 승인
                  </label>
                  <label>
                    <input type="radio" name="decision" checked={form.decision === 'REJECT'} onChange={() => set('decision', 'REJECT')} /> 반려
                  </label>
                </div>
                {form.decision === 'APPROVE' ? (
                  <div className="field">
                    <label htmlFor="member-type">승인할 신분</label>
                    <select id="member-type" className="select" value={form.memberType || r.memberType} onChange={(e) => set('memberType', e.target.value)}>
                      {MEMBER_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {MEMBER_TYPE_LABELS[type]}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <>
                    <div className="field">
                      <label htmlFor="reject-reason">반려 사유</label>
                      <select id="reject-reason" className="select" value={form.rejectReasonCode} onChange={(e) => set('rejectReasonCode', e.target.value)} aria-invalid={Boolean(errors.rejectReasonCode)}>
                        <option value="">고르세요</option>
                        {REJECT_REASONS.map((code) => (
                          <option key={code} value={code}>
                            {REJECT_REASON_LABELS[code]}
                          </option>
                        ))}
                      </select>
                      <FieldError message={errors.rejectReasonCode} />
                    </div>
                    <div className="field">
                      <label htmlFor="reject-text">신청자에게 보일 안내 (선택)</label>
                      <textarea id="reject-text" className="textarea" rows={2} maxLength={500} value={form.rejectReasonText} onChange={(e) => set('rejectReasonText', e.target.value)} />
                    </div>
                  </>
                )}
                <FieldError message={errors.decision || errors.nameMatch || errors.universityMatch} />
                {message && <p className="notice notice--error">{message}</p>}
                <button className="btn btn--primary" type="submit" disabled={busy}>
                  {busy ? '처리하는 중…' : form.decision === 'APPROVE' ? '승인하고 증빙 삭제' : '반려하고 증빙 삭제'}
                </button>
              </form>
            </>
          ) : (
            <div className="notice">심사가 끝난 신청입니다. 증빙 원본은 열람할 수 없습니다.</div>
          )}
        </section>
      </div>
    </AdminShell>
  );
}

export function AdminEvidenceDeletions() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'FAILED';
  const list = useApi(`/api/admin/evidence-deletions${qs({ status })}`);
  const toast = useToast();
  async function retry(id) {
    const result = await api.post(`/api/admin/evidence-deletions/${id}/retry`, {});
    toast(result.status === 'DELETED' ? '삭제를 마쳤습니다.' : '다시 실패했습니다. 자동 재시도가 계속됩니다.');
    list.reload();
  }
  return (
    <AdminShell title="증빙 삭제 현황">
      <StatusTabs value={status} options={[['FAILED', '실패(재시도 중)'], ['PENDING', '대기'], ['DELETED', '완료']]} onChange={(next) => setParams({ status: next })} />
      {list.data?.items.length === 0 && <div className="empty">해당하는 삭제 작업이 없습니다.</div>}
      {list.data?.items.length > 0 && (
        <table className="rev-table">
          <thead>
            <tr>
              <th>작업</th>
              <th>신청</th>
              <th>사유</th>
              <th>시도</th>
              <th>마지막 오류</th>
              <th>다음 시도·완료</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((job) => (
              <tr key={job.id}>
                <td className="num">#{job.id}</td>
                <td>
                  <Link to={`/admin/verifications/${job.requestId}`}>#{job.requestId}</Link> {VERIFICATION_STATUS_LABELS[job.requestStatus]}
                </td>
                <td>{job.triggerReason}</td>
                <td className="num">{job.attempts}</td>
                <td>{job.lastError ?? '—'}</td>
                <td className="num">{formatDateTime(job.completedAt ?? job.nextAttemptAt)}</td>
                <td>
                  {job.status !== 'DELETED' && (
                    <button className="btn btn--small" type="button" onClick={() => retry(job.id)}>
                      지금 다시 시도
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </AdminShell>
  );
}

export function AdminReviews() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'OPEN';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const list = useApi(`/api/admin/reviews${qs({ status, page })}`);
  return (
    <AdminShell title="신고 검토">
      <StatusTabs value={status} options={[['OPEN', '열림'], ['RESOLVED', '처리 완료'], ['DISMISSED', '기각']]} onChange={(next) => setParams({ status: next })} />
      {list.data?.items.length === 0 && <div className="empty">검토할 신고가 없습니다.</div>}
      {list.data?.items.length > 0 && (
        <ul className="doc-list">
          {list.data.items.map((item) => (
            <li key={item.id} className="doc-list__item">
              <h2 className="doc-list__title">
                <Link to={`/admin/reviews/${item.id}`}>
                  {item.university.name} / {item.document.title} r{item.revision.number}
                </Link>{' '}
                {item.isUrgent && <span className="badge badge--danger">긴급</span>}
              </h2>
              <span className="doc-list__aside">신고 {item.reportCount}건</span>
              <p className="doc-list__meta">
                <span>{timeAgo(item.openedAt)} 등록</span>
                <span>{item.reasons.map((r) => REPORT_REASON_LABELS[r]).join(', ')}</span>
                {item.revision.isHidden && <span className="badge">버전 숨김</span>}
                {item.document.status === 'HIDDEN' && <span className="badge">문서 숨김</span>}
                {item.reportsAfterClose > 0 && <span className="badge badge--warn">종료 후 신고 {item.reportsAfterClose}건</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {list.data && <Pagination page={page} hasNext={list.data.hasNext} onChange={(next) => setParams({ status, page: String(next) })} />}
    </AdminShell>
  );
}

const CASE_ACTIONS = ['HIDE_REVISION', 'UNHIDE_REVISION', 'HIDE_DOCUMENT', 'UNHIDE_DOCUMENT', 'RESOLVE_CASE', 'DISMISS_CASE'];

export function AdminReviewDetail() {
  const { id } = useParams();
  const toast = useToast();
  const detail = useApi(`/api/admin/reviews/${id}`);
  const [actionType, setActionType] = useState('HIDE_REVISION');
  const [reason, setReason] = useState('');
  const [policyRef, setPolicyRef] = useState('');
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  if (detail.error) return <AdminShell title="신고 검토"><p className="notice notice--error">{detail.error.message}</p></AdminShell>;
  if (!detail.data) return <AdminShell title="신고 검토"><Loading /></AdminShell>;
  const c = detail.data;
  const reported = c.reportedRevision;
  const current = c.currentPublicRevision;
  const docLink = documentPath(c.document.university.slug, c.document.title);

  async function act(type, extra = {}) {
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const body = { actionType: type, reviewCaseId: c.id, reason, policyRef: policyRef || null, ...extra };
      if (type === 'HIDE_REVISION' || type === 'UNHIDE_REVISION') body.revisionId = reported.id;
      if (type === 'HIDE_DOCUMENT' || type === 'UNHIDE_DOCUMENT') body.documentId = c.document.id;
      const result = await api.post('/api/admin/moderation-actions', body);
      toast(`${MODERATION_ACTION_LABELS[type]} 처리했습니다.${result.publicRevisionBefore !== result.publicRevisionAfter ? ' 공개 버전이 바뀌었습니다.' : ''}`);
      detail.reload();
    } catch (error) {
      if (error.code === 'VALIDATION_ERROR') setErrors(error.fields);
      else setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminShell title={`검토 #${c.id}`}>
      <div className="stack">
        <div className="notice">
          <p>
            <strong>
              {c.document.university.name} / <Link to={docLink}>{c.document.title}</Link> r{reported.number}
            </strong>{' '}
            {c.isUrgent && <span className="badge badge--danger">긴급</span>} 상태: {c.status === 'OPEN' ? '열림' : c.status === 'RESOLVED' ? '처리 완료' : '기각'}
            {c.closedAt && ` (${formatDateTime(c.closedAt)}, ${c.closedBy})`}
          </p>
          <p>
            신고된 버전 {reported.isHidden ? '숨김' : '공개'} / 문서 {c.document.status === 'HIDDEN' ? '숨김' : '공개'} /{' '}
            {c.reportedIsCurrent ? '신고된 버전이 현재 공개본입니다.' : current ? `현재 공개본은 r${current.number}입니다.` : '현재 공개본이 없습니다.'}
            {c.reportedIsCurrent && !reported.isHidden && (c.fallbackIfHidden ? ` 숨기면 r${c.fallbackIfHidden.number}이 대신 공개됩니다.` : ' 숨기면 공개본이 없어 문서가 보이지 않게 됩니다.')}
          </p>
        </div>

        <section className="sheet">
          <h2 className="section-title">신고 {c.reports.length}건</h2>
          <ul className="guidelines" style={{ marginTop: 10 }}>
            {c.reports.map((report) => (
              <li key={report.id}>
                <strong>{REPORT_REASON_LABELS[report.reasonCode]}</strong> {report.isUrgent && <span className="badge badge--warn">긴급 사유</span>} — {report.reporterNickname},{' '}
                {formatDateTime(report.createdAt)}
                {report.description && <div className="field__hint">{report.description}</div>}
              </li>
            ))}
          </ul>
        </section>

        <div className="grid-2">
          <section className="sheet">
            <h2 className="section-title">신고된 버전 r{reported.number}</h2>
            <p className="field__hint" style={{ marginBottom: 12 }}>
              {formatDateTime(reported.createdAt)}, {reported.author.nickname} <MemberBadge type={reported.author.badge} />
            </p>
            <MarkdownView markdown={reported.markdown} universitySlug={c.document.university.slug} />
            {reported.media.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <h3 style={{ fontSize: 'var(--step-0)' }}>이 버전의 이미지</h3>
                <ul className="guidelines">
                  {reported.media.map((m) => (
                    <li key={m.id}>
                      <a href={`/api/media/${m.id}`} target="_blank" rel="noopener">
                        이미지 #{m.id}
                      </a>{' '}
                      ({m.width}×{m.height}) {m.isHidden && <span className="badge">숨김</span>}{' '}
                      <button className="btn btn--small" type="button" disabled={busy} onClick={() => act(m.isHidden ? 'UNHIDE_MEDIA' : 'HIDE_MEDIA', { mediaId: m.id })}>
                        {m.isHidden ? '이미지 숨김 해제' : '이미지 숨김'}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
          <section className="sheet">
            <h2 className="section-title">{current ? `현재 공개본 r${current.number}과 비교` : '현재 공개본'}</h2>
            {current ? (
              <DiffView oldText={reported.markdown} newText={current.markdown} oldLabel={`신고된 r${reported.number}`} newLabel={`공개 r${current.number}`} />
            ) : (
              <p className="field__hint">{c.reportedIsCurrent ? '신고된 버전이 현재 공개본입니다.' : '현재 공개본이 없습니다.'}</p>
            )}
          </section>
        </div>

        <form
          className="sheet"
          onSubmit={(event) => {
            event.preventDefault();
            act(actionType);
          }}
          noValidate
        >
          <h2 className="section-title">조치</h2>
          <p className="field__hint" style={{ marginBottom: 12 }}>
            신고 수만으로는 숨기지 않습니다. 약관·운영정책에 따라 판단하고 근거를 남겨 주세요. 조치마다 처리자와 시각이 기록됩니다.
          </p>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="action-type">조치 종류</label>
              <select id="action-type" className="select" value={actionType} onChange={(e) => setActionType(e.target.value)}>
                {CASE_ACTIONS.map((type) => (
                  <option key={type} value={type}>
                    {MODERATION_ACTION_LABELS[type]}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="policy-ref">적용 조항 (선택)</label>
              <input id="policy-ref" className="input" value={policyRef} onChange={(e) => setPolicyRef(e.target.value)} placeholder="예: 운영정책 2조(개인정보)" />
            </div>
          </div>
          <div className="field">
            <label htmlFor="action-reason">근거</label>
            <textarea id="action-reason" className="textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={Boolean(errors.reason)} />
            <FieldError message={errors.reason} />
          </div>
          {message && <p className="notice notice--error">{message}</p>}
          <button className="btn btn--primary" type="submit" disabled={busy}>
            {MODERATION_ACTION_LABELS[actionType]} 실행
          </button>
        </form>

        {c.actions.length > 0 && (
          <section className="sheet">
            <h2 className="section-title">조치 기록</h2>
            <table className="rev-table" style={{ marginTop: 10 }}>
              <tbody>
                {c.actions.map((a) => (
                  <tr key={a.id}>
                    <td className="num">{formatDateTime(a.createdAt)}</td>
                    <td>{MODERATION_ACTION_LABELS[a.actionType]}</td>
                    <td>{a.actorNickname}</td>
                    <td>
                      {a.reason}
                      {a.policyRef && <span className="field__hint"> ({a.policyRef})</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </AdminShell>
  );
}

export function AdminSettingsPage() {
  const settings = useApi('/api/setup/settings');
  const toast = useToast();
  const [view, setView] = useState(null);
  const [message, setMessage] = useState(null);
  const current = view ?? settings.data;

  async function revoke(admin) {
    if (!window.confirm(`${admin.nickname}의 운영자 권한을 회수할까요?`)) return;
    try {
      setView(await api.delete(`/api/setup/admins/${admin.id}`));
      toast('운영자 권한을 회수했습니다.');
    } catch (error) {
      setMessage(error.message);
    }
  }

  return (
    <AdminShell title="사이트 설정">
      {settings.error && <p className="notice notice--error">{settings.error.message}</p>}
      {!current && !settings.error && <Loading />}
      {current && (
        <div className="stack">
          <section className="sheet stack" aria-labelledby="admins-now">
            <h2 className="section-title" id="admins-now">
              현재 운영자
            </h2>
            <ul className="doc-list">
              {current.admins.map((admin) => (
                <li key={admin.id} className="doc-list__item">
                  <strong>{admin.nickname}</strong>
                  <span className="doc-list__aside">
                    <button className="btn btn--small btn--quiet" type="button" onClick={() => revoke(admin)}>
                      권한 회수
                    </button>
                  </span>
                  <span className="doc-list__meta">{admin.email}</span>
                </li>
              ))}
            </ul>
            {message && <p className="notice notice--error">{message}</p>}
          </section>
          <SettingsForm
            key={current.updatedAt ?? 'initial'}
            initial={current}
            onSaved={(next) => {
              setView(next);
              toast('설정을 저장했습니다.');
            }}
          />
        </div>
      )}
    </AdminShell>
  );
}
