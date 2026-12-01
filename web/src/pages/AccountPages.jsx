// 내 계정 · 학생 인증 신청
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import {
  EVIDENCE_TYPE_LABELS,
  EVIDENCE_TYPES,
  LIMITS,
  MEMBER_TYPE_LABELS,
  MEMBER_TYPES,
  REJECT_REASON_LABELS,
  universityPath,
  VERIFICATION_STATUS_LABELS,
} from '@uniwiki/shared';
import { api } from '../api.js';
import { useAuth, useToast } from '../app-state.jsx';
import { useApi, useDocumentTitle } from '../hooks.js';
import { formatBytes, formatDate } from '../format.js';
import { Dialog, FieldError, Loading, MemberBadge } from '../components/ui.jsx';

function RequireLogin({ children }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!user) return <Navigate to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return children;
}

const STATUS_BADGE = { PENDING: 'badge--warn', APPROVED: 'badge--ok', REJECTED: 'badge--danger', EXPIRED: '', CANCELLED: '' };
const EVIDENCE_STATUS = { STORED: '심사 중 보관', PENDING: '삭제 진행 중', DELETED: '삭제됨', FAILED: '삭제 재시도 중' };

function ProfileForm({ user, onSaved }) {
  const toast = useToast();
  const [nickname, setNickname] = useState(user.nickname);
  const [name, setName] = useState(user.name);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const changed = nickname !== user.nickname || name !== user.name;

  async function save(event) {
    event.preventDefault();
    setErrors({});
    setMessage(null);
    try {
      await api.patch('/api/me', {
        ...(nickname !== user.nickname ? { nickname } : {}),
        ...(name !== user.name ? { name } : {}),
      });
      toast('계정 정보를 바꿨습니다.');
      onSaved();
    } catch (error) {
      if (error.code === 'NICKNAME_TAKEN') setErrors({ nickname: error.message });
      else if (error.code === 'VALIDATION_ERROR') setErrors(error.fields);
      else setMessage(error.message);
    }
  }

  return (
    <form className="sheet" onSubmit={save} noValidate>
      <h2 className="section-title">계정 정보</h2>
      <dl className="kv" style={{ margin: '12px 0 20px' }}>
        <dt>이메일</dt>
        <dd>{user.email} (Google 계정)</dd>
        <dt>가입 대학</dt>
        <dd>{user.primaryUniversity?.name}</dd>
      </dl>
      <div className="field">
        <label htmlFor="acc-nickname">닉네임</label>
        <input id="acc-nickname" className="input" maxLength={LIMITS.NICKNAME_MAX} value={nickname} onChange={(e) => setNickname(e.target.value)} aria-invalid={Boolean(errors.nickname)} />
        <p className="field__hint">바꾸면 지금까지 쓴 이력의 작성자 표시도 새 닉네임으로 보입니다.</p>
        <FieldError message={errors.nickname} />
      </div>
      <div className="field">
        <label htmlFor="acc-name">이름</label>
        <input id="acc-name" className="input" maxLength={LIMITS.NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} disabled={!user.canEditName} aria-invalid={Boolean(errors.name)} />
        <p className="field__hint">
          {user.canEditName ? '학생 인증 서류의 이름과 같아야 합니다. 공개되지 않습니다.' : '학생 인증을 신청한 뒤에는 이름을 바꿀 수 없습니다. 바꿔야 하면 운영자에게 문의해 주세요.'}
        </p>
        <FieldError message={errors.name} />
      </div>
      {message && <p className="notice notice--error">{message}</p>}
      <button className="btn" type="submit" disabled={!changed}>
        변경 저장
      </button>
    </form>
  );
}

function WithdrawDialog({ open, onClose, nickname }) {
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState(null);
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  async function withdraw(event) {
    event.preventDefault();
    try {
      await api.delete('/api/me', { confirmNickname: confirm });
      await refresh();
      toast('탈퇴를 마쳤습니다. 그동안 함께해 주셔서 고맙습니다.');
      navigate('/');
    } catch (err) {
      setError(err.fields?.confirmNickname ?? err.message);
    }
  }
  return (
    <Dialog open={open} onClose={onClose} labelledBy="withdraw-title">
      <form onSubmit={withdraw}>
        <h2 id="withdraw-title">회원 탈퇴</h2>
        <div className="stack">
          <p>탈퇴하면 이름·이메일이 지워지고, 심사 중인 증빙은 바로 삭제되며, 학생 인증도 끝납니다.</p>
          <p>지금까지 쓴 문서 이력은 위키 기록으로 남고 작성자는 &lsquo;탈퇴한 회원&rsquo;으로 표시됩니다.</p>
          <div className="field">
            <label htmlFor="withdraw-confirm">확인을 위해 닉네임 &lsquo;{nickname}&rsquo;을 입력하세요</label>
            <input id="withdraw-confirm" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            <FieldError message={error} />
          </div>
        </div>
        <div className="btn-row">
          <button className="btn btn--danger" type="submit" disabled={confirm !== nickname}>
            탈퇴하기
          </button>
          <button className="btn btn--quiet" type="button" onClick={onClose}>
            취소
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function AccountContent() {
  useDocumentTitle('내 계정');
  const { user, refresh, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const requests = useApi('/api/verifications/me');
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  async function cancel(id) {
    if (!window.confirm('이 인증 신청을 취소할까요? 올린 증빙은 바로 삭제됩니다.')) return;
    try {
      await api.post(`/api/verifications/${id}/cancel`, {});
      toast('신청을 취소하고 증빙을 삭제했습니다.');
      requests.reload();
      refresh();
    } catch (error) {
      toast(error.message);
    }
  }

  return (
    <div className="container">
      <div className="page-head">
        <h1>내 계정</h1>
      </div>
      <div className="grid-2">
        <ProfileForm key={`${user.nickname}:${user.name}`} user={user} onSaved={refresh} />
        <section className="sheet stack" aria-labelledby="membership-title">
          <h2 className="section-title" id="membership-title">
            학생 인증
          </h2>
          {user.memberships.length ? (
            <ul className="guidelines">
              {user.memberships.map((m) => (
                <li key={m.universityId}>
                  <Link to={universityPath(m.slug)}>{m.name}</Link> <MemberBadge type={m.memberType} />
                </li>
              ))}
            </ul>
          ) : (
            <p>아직 인증한 대학이 없어요. 인증을 마치면 그 대학 문서를 만들고 고칠 수 있습니다.</p>
          )}
          <Link className="btn btn--primary" to="/account/verify">
            학생 인증 신청
          </Link>
          <h3 style={{ fontSize: 'var(--step-1)' }}>신청 내역</h3>
          {requests.loading && <Loading />}
          {requests.data?.items.length === 0 && <p className="field__hint">신청 내역이 없습니다.</p>}
          {requests.data?.items.length > 0 && (
            <ul className="doc-list">
              {requests.data.items.map((r) => (
                <li key={r.id} className="doc-list__item">
                  <div>
                    <strong>{r.university.name}</strong> {MEMBER_TYPE_LABELS[r.memberType]}{' '}
                    <span className={`badge ${STATUS_BADGE[r.status]}`}>{VERIFICATION_STATUS_LABELS[r.status]}</span>
                  </div>
                  <div className="doc-list__aside">{formatDate(r.createdAt)}</div>
                  <div className="doc-list__meta">
                    <span>{EVIDENCE_TYPE_LABELS[r.evidenceType]}</span>
                    <span>증빙 원본: {EVIDENCE_STATUS[r.evidenceStatus] ?? '—'}</span>
                    {r.status === 'PENDING' && <span>{formatDate(r.expiresAt)}까지 심사</span>}
                  </div>
                  {r.status === 'REJECTED' && (
                    <p className="doc-list__snippet">
                      반려 사유: {REJECT_REASON_LABELS[r.rejectReasonCode] ?? r.rejectReasonCode}
                      {r.rejectReasonText ? ` — ${r.rejectReasonText}` : ''}. 내용을 고쳐 다시 신청할 수 있어요.
                    </p>
                  )}
                  {r.status === 'PENDING' && (
                    <div className="btn-row doc-list__snippet">
                      <a className="btn btn--small" href={`/api/verifications/${r.id}/evidence`} target="_blank" rel="noopener">
                        올린 증빙 확인
                      </a>
                      <button className="btn btn--small btn--quiet" type="button" onClick={() => cancel(r.id)}>
                        신청 취소
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="sheet stack" style={{ marginTop: 20 }} aria-labelledby="session-title">
        <h2 className="section-title" id="session-title">
          로그인 관리
        </h2>
        <div className="btn-row">
          <button
            className="btn"
            type="button"
            onClick={async () => {
              await api.post('/api/auth/logout-all', {});
              await logout().catch(() => {});
              toast('모든 기기에서 로그아웃했습니다.');
              navigate('/');
            }}
          >
            모든 기기에서 로그아웃
          </button>
          <button className="btn btn--danger" type="button" onClick={() => setWithdrawOpen(true)}>
            회원 탈퇴
          </button>
        </div>
      </section>
      <WithdrawDialog open={withdrawOpen} onClose={() => setWithdrawOpen(false)} nickname={user.nickname} />
    </div>
  );
}

export function AccountPage() {
  return (
    <RequireLogin>
      <AccountContent />
    </RequireLogin>
  );
}

const SUGGESTED_EVIDENCE = {
  ADMITTED: ['ACCEPTANCE_LETTER', 'ADMISSION_CERT'],
  ENROLLED: ['ENROLLMENT_CERT', 'STUDENT_ID', 'ADMISSION_CERT'],
  ON_LEAVE: ['LEAVE_CERT', 'STUDENT_ID'],
  GRADUATED: ['GRADUATION_CERT'],
};

function VerifyContent() {
  useDocumentTitle('학생 인증 신청');
  const [params] = useSearchParams();
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const universities = useApi('/api/universities');
  const [universityId, setUniversityId] = useState(params.get('u') ?? String(user.primaryUniversity?.id ?? ''));
  const [memberType, setMemberType] = useState('ENROLLED');
  const [evidenceType, setEvidenceType] = useState('ENROLLMENT_CERT');
  const [file, setFile] = useState(null);
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const suggested = SUGGESTED_EVIDENCE[memberType];
    if (!suggested.includes(evidenceType)) setEvidenceType(suggested[0]);
  }, [memberType, evidenceType]);

  if (!universities.data) return <Loading />;

  async function submit(event) {
    event.preventDefault();
    const local = {};
    if (!universityId) local.universityId = '대학을 고르세요.';
    if (!file) local.evidence = '증빙 파일을 올려 주세요.';
    else if (file.size > 10 * 1024 * 1024) local.evidence = '10MB 이하 파일만 올릴 수 있어요.';
    if (!agree) local.agree = '증빙 처리 방식에 동의해 주세요.';
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.append('universityId', universityId);
      form.append('memberType', memberType);
      form.append('evidenceType', evidenceType);
      form.append('evidence', file);
      await api.upload('/api/verifications', form);
      await refresh();
      toast('인증 신청을 접수했습니다. 심사 결과는 내 계정에서 확인할 수 있어요.');
      // 편집하려던 문서에서 왔으면 그곳으로, 아니면 신청 상태를 볼 수 있는 내 계정으로 보낸다.
      const returnTo = params.get('returnTo');
      const usable = returnTo && returnTo !== '/' && returnTo.startsWith('/') && !returnTo.startsWith('//');
      navigate(usable ? returnTo : '/account');
    } catch (error) {
      if (error.code === 'VALIDATION_ERROR') setErrors(error.fields);
      else if (error.code === 'VERIFICATION_PENDING') setMessage('이 대학으로 심사 중인 신청이 이미 있어요. 결과를 기다리거나 내 계정에서 취소한 뒤 다시 신청해 주세요.');
      else setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container narrow">
      <div className="page-head">
        <h1>학생 인증 신청</h1>
        <p>운영자가 증빙의 이름·대학을 가입 정보({user.name})와 대조합니다. 승인되면 그 대학 문서를 만들고 고칠 수 있어요.</p>
      </div>
      <form className="sheet" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="v-university">대학</label>
          <select id="v-university" className="select" value={universityId} onChange={(e) => setUniversityId(e.target.value)} aria-invalid={Boolean(errors.universityId)}>
            <option value="">대학을 고르세요</option>
            {universities.data.items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <FieldError message={errors.universityId} />
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend className="field__label" style={{ fontWeight: 600, marginBottom: 6 }}>
            신분
          </legend>
          <div className="radio-list" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
            {MEMBER_TYPES.map((type) => (
              <label key={type}>
                <input type="radio" name="memberType" value={type} checked={memberType === type} onChange={() => setMemberType(type)} />
                {MEMBER_TYPE_LABELS[type]}
              </label>
            ))}
          </div>
          <p className="field__hint">닉네임 옆에 배지로 표시됩니다. 합격생도 편집할 수 있고, 입학 후 재학 증빙으로 다시 인증하면 재학생으로 바뀝니다.</p>
        </fieldset>
        <div className="field">
          <label htmlFor="v-evidence-type">증빙 종류</label>
          <select id="v-evidence-type" className="select" value={evidenceType} onChange={(e) => setEvidenceType(e.target.value)}>
            {EVIDENCE_TYPES.map((type) => (
              <option key={type} value={type}>
                {EVIDENCE_TYPE_LABELS[type]}
                {SUGGESTED_EVIDENCE[memberType].includes(type) ? '' : ' (신분과 맞는지 확인)'}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="v-file">증빙 파일</label>
          <input id="v-file" className="input" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-invalid={Boolean(errors.evidence)} aria-describedby="v-file-hint" />
          <p className="field__hint" id="v-file-hint">
            JPG·PNG·WebP 이미지나 PDF, 10MB 이하{file ? ` (선택: ${file.name}, ${formatBytes(file.size)})` : ''}. 이름과 학교명만 보이면 되니 학번·생년월일·사진은 가려서 올려도 됩니다.
          </p>
          <FieldError message={errors.evidence} />
        </div>
        <div className="notice" style={{ marginBottom: 16 }}>
          <p>
            <strong>증빙은 이렇게 처리합니다</strong>
          </p>
          <ul className="guidelines">
            <li>암호화해 공개 이미지와 분리된 곳에 보관하고, 회원님과 심사 운영자만 볼 수 있습니다.</li>
            <li>승인·반려가 결정되면 바로 원본을 삭제합니다. 결과·처리 시각·처리자만 남깁니다.</li>
            <li>{formatDate(new Date(Date.now() + 14 * 86400000))}까지 심사하지 못하면 신청이 만료되고 원본은 자동으로 삭제됩니다.</li>
          </ul>
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>위 방식으로 증빙을 처리하는 데 동의합니다. (필수)</span>
        </label>
        <FieldError message={errors.agree} />
        {message && <p className="notice notice--error">{message}</p>}
        <button className="btn btn--primary" type="submit" disabled={busy} style={{ marginTop: 16 }}>
          {busy ? '올리는 중…' : '인증 신청하기'}
        </button>
      </form>
      <p className="field__hint" style={{ marginTop: 12 }}>
        신청 기록: <Link to="/account">내 계정</Link>
        {user.pendingVerificationCount ? `에서 심사 중인 신청 ${user.pendingVerificationCount}건을 볼 수 있어요.` : ''}
      </p>
    </div>
  );
}

export function VerifyPage() {
  return (
    <RequireLogin>
      <VerifyContent />
    </RequireLogin>
  );
}
