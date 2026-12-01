// 로그인(Google) · 가입 정보 입력
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { LIMITS } from '@uniwiki/shared';
import { api } from '../api.js';
import { useAuth, useToast } from '../app-state.jsx';
import { useApi, useDocumentTitle } from '../hooks.js';
import { FieldError, Loading } from '../components/ui.jsx';

const LOGIN_ERRORS = {
  expired: '로그인 시간이 지났습니다. 다시 시도해 주세요.',
  cancelled: 'Google 로그인을 취소했습니다.',
  state: '로그인 요청을 확인하지 못했습니다. 다시 시도해 주세요.',
  google: 'Google에서 로그인 정보를 받지 못했습니다. 잠시 후 다시 시도해 주세요.',
  email_unverified: 'Google 계정의 이메일이 확인되지 않았습니다. Google 계정에서 이메일을 확인한 뒤 다시 시도해 주세요.',
  email_in_use: '이 이메일로 이미 가입한 계정이 있습니다. 처음 가입한 방법으로 로그인해 주세요.',
};

export function LoginPage() {
  useDocumentTitle('로그인');
  const [params] = useSearchParams();
  const { user, loginMethods, loading, refresh } = useAuth();
  const navigate = useNavigate();
  const returnTo = params.get('returnTo') || '/';
  const error = LOGIN_ERRORS[params.get('error')];
  const [devEmail, setDevEmail] = useState('');
  const [devError, setDevError] = useState(null);

  useEffect(() => {
    if (user) navigate(returnTo, { replace: true });
  }, [user, navigate, returnTo]);

  if (loading) return <Loading />;

  async function devLogin(event) {
    event.preventDefault();
    setDevError(null);
    try {
      const result = await api.post('/api/auth/dev-login', { email: devEmail, returnTo });
      if (result.status === 'SIGNUP_REQUIRED') navigate('/signup');
      else await refresh();
    } catch (err) {
      setDevError(err.fields?.email ?? err.message);
    }
  }

  return (
    <div className="container narrow">
      <div className="page-head">
        <h1>로그인</h1>
        <p>UniWiki는 Google 계정으로 로그인합니다. 비밀번호를 따로 만들지 않아도 돼요.</p>
      </div>
      {error && (
        <p className="notice notice--error" role="alert" style={{ marginBottom: 20 }}>
          {error}
        </p>
      )}
      <div className="sheet stack">
        {loginMethods.google ? (
          <a className="btn btn--primary" style={{ width: '100%', minHeight: 48 }} href={`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`}>
            Google로 계속하기
          </a>
        ) : (
          <p className="notice">
            아직 Google 로그인이 연결되지 않았습니다. 운영자라면 설치 때 받은 <strong>설정 링크</strong>(<Link to="/setup">/setup</Link>)에서 연결해 주세요.
          </p>
        )}
        <p className="field__hint">
          처음이면 Google 로그인 뒤 이름·닉네임·대학을 입력해 가입을 마칩니다. 계속하면 <Link to="/terms">이용약관</Link>과{' '}
          <Link to="/privacy">개인정보처리방침</Link>을 확인한 것으로 봅니다.
        </p>
      </div>
      {loginMethods.dev && (
        <form className="sheet stack" style={{ marginTop: 20 }} onSubmit={devLogin}>
          <h2 style={{ fontSize: 'var(--step-1)' }}>개발용 로그인</h2>
          <p className="field__hint">DEV_LOGIN이 켜진 개발 서버에서만 보입니다. 운영 서버에서는 켤 수 없습니다.</p>
          <div className="field">
            <label htmlFor="dev-email">이메일</label>
            <input id="dev-email" className="input" type="email" value={devEmail} onChange={(e) => setDevEmail(e.target.value)} />
            <FieldError message={devError} />
          </div>
          <button className="btn" type="submit">
            개발용으로 로그인
          </button>
        </form>
      )}
    </div>
  );
}

export function SignupPage() {
  useDocumentTitle('가입');
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useAuth();
  const ticket = useApi('/api/auth/signup-ticket');
  const universities = useApi('/api/universities');
  const [form, setForm] = useState({ name: '', nickname: '', universityId: '', agreeTerms: false, agreePrivacy: false, confirmAge: false });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (ticket.data?.nameHint) setForm((prev) => (prev.name ? prev : { ...prev, name: ticket.data.nameHint }));
  }, [ticket.data]);

  if (ticket.error) {
    return (
      <div className="container narrow">
        <div className="page-head">
          <h1>가입</h1>
        </div>
        <p className="notice notice--error">
          {ticket.error.message} <Link to="/login">로그인 화면으로</Link>
        </p>
      </div>
    );
  }
  if (!ticket.data || !universities.data) return <Loading />;
  const set = (name) => (event) => setForm((prev) => ({ ...prev, [name]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const result = await api.post('/api/auth/register', { ...form, universityId: Number(form.universityId) || null });
      await refresh();
      toast('가입을 마쳤습니다. 학생 인증을 신청하면 문서를 쓸 수 있어요.');
      navigate(`/account/verify?u=${form.universityId}&returnTo=${encodeURIComponent(result.returnTo || '/')}`);
    } catch (error) {
      if (error.code === 'NICKNAME_TAKEN') setErrors({ nickname: error.message });
      else if (error.code === 'VALIDATION_ERROR') setErrors(error.fields);
      else setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container narrow">
      <div className="page-head">
        <h1>가입 정보 입력</h1>
        <p>{ticket.data.email} 계정으로 가입합니다.</p>
      </div>
      <form className="sheet" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="name">이름</label>
          <input id="name" className="input" autoComplete="name" maxLength={LIMITS.NAME_MAX} value={form.name} onChange={set('name')} aria-invalid={Boolean(errors.name)} aria-describedby="name-hint" />
          <p className="field__hint" id="name-hint">
            학생 인증 서류의 이름과 같게 적어 주세요. 다른 회원에게는 보이지 않습니다.
          </p>
          <FieldError message={errors.name} />
        </div>
        <div className="field">
          <label htmlFor="nickname">닉네임</label>
          <input id="nickname" className="input" autoComplete="nickname" maxLength={LIMITS.NICKNAME_MAX} value={form.nickname} onChange={set('nickname')} aria-invalid={Boolean(errors.nickname)} aria-describedby="nickname-hint" />
          <p className="field__hint" id="nickname-hint">
            문서 작성자로 표시됩니다. 한글·영문·숫자·밑줄 {LIMITS.NICKNAME_MIN}~{LIMITS.NICKNAME_MAX}자.
          </p>
          <FieldError message={errors.nickname} />
        </div>
        <div className="field">
          <label htmlFor="university">대학</label>
          <select id="university" className="select" value={form.universityId} onChange={set('universityId')} aria-invalid={Boolean(errors.universityId)}>
            <option value="">대학을 고르세요</option>
            {universities.data.items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <p className="field__hint">다른 대학도 나중에 따로 인증할 수 있어요.</p>
          <FieldError message={errors.universityId} />
        </div>

        <div className="notice" style={{ margin: '8px 0 16px' }}>
          <p>
            <strong>수집하는 정보</strong> 이메일(Google 계정), 이름, 닉네임, 대학. 나이·성별은 받지 않습니다.
          </p>
          <p>
            <strong>이용 목적</strong> 회원 관리, 학생 인증 심사, 작성자 표시(닉네임만 공개)
          </p>
          <p>
            <strong>보관 기간</strong> 탈퇴할 때까지. 탈퇴하면 이름·이메일을 지우고 작성 이력은 &lsquo;탈퇴한 회원&rsquo;으로 남깁니다.
          </p>
        </div>
        <label className="checkbox">
          <input type="checkbox" checked={form.agreeTerms} onChange={set('agreeTerms')} />
          <span>
            <Link to="/terms" target="_blank">
              이용약관
            </Link>
            에 동의합니다. (필수)
          </span>
        </label>
        <FieldError message={errors.agreeTerms} />
        <label className="checkbox">
          <input type="checkbox" checked={form.agreePrivacy} onChange={set('agreePrivacy')} />
          <span>
            위 개인정보 수집·이용에 동의합니다. (필수){' '}
            <Link to="/privacy" target="_blank">
              자세히
            </Link>
          </span>
        </label>
        <FieldError message={errors.agreePrivacy} />
        <label className="checkbox">
          <input type="checkbox" checked={form.confirmAge} onChange={set('confirmAge')} />
          <span>만 14세 이상입니다. (필수)</span>
        </label>
        <FieldError message={errors.confirmAge} />
        {message && <p className="notice notice--error">{message}</p>}
        <button className="btn btn--primary" type="submit" disabled={busy} style={{ marginTop: 16 }}>
          {busy ? '가입하는 중…' : '가입하기'}
        </button>
      </form>
    </div>
  );
}
