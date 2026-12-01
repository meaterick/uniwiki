// 설치 직후 설정 화면: 서버 설치 결과에 나온 링크(/setup?token=…)로 연다.
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../app-state.jsx';
import { useDocumentTitle } from '../hooks.js';
import { SettingsForm } from '../components/SettingsForm.jsx';
import { FieldError, Loading } from '../components/ui.jsx';

export function SetupPage() {
  useDocumentTitle('사이트 설정');
  const { refresh } = useAuth();
  const [token, setToken] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '');
  const [tokenInput, setTokenInput] = useState('');
  const [status, setStatus] = useState(null);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(false);

  // 토큰이 브라우저 기록·리퍼러에 남지 않게 주소에서 지운다.
  useEffect(() => {
    if (window.location.search.includes('token=')) window.history.replaceState(null, '', '/setup');
  }, []);

  useEffect(() => {
    api.get('/api/setup/status').then(setStatus).catch(setError);
  }, []);

  useEffect(() => {
    if (!token) return;
    setError(null);
    api
      .get('/api/setup/settings', { headers: { 'X-Setup-Token': token } })
      .then(setView)
      .catch((err) => {
        setError(err);
        setView(null);
      });
  }, [token]);

  if (!status && !error) return <Loading />;

  return (
    <div className="container narrow" style={{ maxWidth: 760 }}>
      <div className="page-head">
        <h1>사이트 설정</h1>
        <p>Google 로그인과 운영자를 정하면 UniWiki를 바로 쓸 수 있습니다. 서버에 접속할 필요는 없습니다.</p>
      </div>

      {status && !status.https && (
        <div className="notice" style={{ marginBottom: 16 }}>
          <p>
            <strong>HTTPS 인증서를 준비하는 중입니다.</strong> 서버가 몇 분 안에 인증서를 받으면 https:// 주소로 열립니다. 이 페이지를 https://로 다시
            열어 주세요.
          </p>
        </div>
      )}

      {saved && (
        <div className="notice notice--ok stack" role="status" style={{ marginBottom: 16 }}>
          <p>
            <strong>저장했습니다.</strong> 이제 운영자 이메일의 Google 계정으로 로그인해 가입을 마치면 운영자가 됩니다.
          </p>
          <p>
            <Link to="/login">로그인하러 가기</Link>. 이후 설정은 로그인해서 &lsquo;운영 → 설정&rsquo;에서 바꿀 수 있습니다.
          </p>
        </div>
      )}

      {!view && (
        <form
          className="sheet stack"
          onSubmit={(event) => {
            event.preventDefault();
            setToken(tokenInput.trim());
          }}
        >
          <p>
            설치가 끝날 때 받은 <strong>설정 링크</strong>로 들어오면 자동으로 열립니다. 링크가 없으면 설정 토큰을 넣어 주세요(OCI 스택의 출력값 &lsquo;setup_token&rsquo;).
          </p>
          <div className="field">
            <label htmlFor="setup-token">설정 토큰</label>
            <input id="setup-token" className="input" type="password" value={tokenInput} onChange={(e) => setTokenInput(e.target.value)} autoComplete="off" />
            <FieldError message={error?.message} />
          </div>
          <button className="btn btn--primary" type="submit" disabled={!tokenInput.trim()}>
            설정 열기
          </button>
          {status && !status.setupRequired && (
            <p className="field__hint">
              이미 설정을 마친 사이트입니다. 운영자라면 <Link to="/admin/settings">운영 → 설정</Link>에서 바꿀 수 있습니다.
            </p>
          )}
        </form>
      )}

      {view && (
        <SettingsForm
          initial={view}
          headers={{ 'X-Setup-Token': token }}
          onSaved={(next) => {
            setView(next);
            setSaved(true);
            refresh();
            window.scrollTo(0, 0);
          }}
        />
      )}
    </div>
  );
}
