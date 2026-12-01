// 사이트 설정 양식: 설치 직후 /setup(설정 토큰)과 운영 → 설정(운영자 로그인)이 함께 쓴다.
import { useState } from 'react';
import { api } from '../api.js';
import { FieldError } from './ui.jsx';

function CopyField({ label, value }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="field">
      <span className="field__label">{label}</span>
      <div className="btn-row" style={{ flexWrap: 'nowrap' }}>
        <input className="input" readOnly value={value} onFocus={(e) => e.target.select()} aria-label={label} />
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            } catch {
              setCopied(false);
            }
          }}
        >
          {copied ? '복사됨' : '복사'}
        </button>
      </div>
    </div>
  );
}

/**
 * @param {{ initial: object, headers?: object, onSaved: (view: object) => void }} props
 *   initial: GET /api/setup/settings 응답
 */
export function SettingsForm({ initial, headers, onSaved }) {
  const [form, setForm] = useState({
    googleClientId: initial.googleClientId ?? '',
    googleClientSecret: '',
    adminEmails: (initial.adminEmails ?? []).join(', '),
    discordWebhookUrl: '',
    domain: initial.domain?.requested ?? '',
  });
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (name) => (event) => setForm((prev) => ({ ...prev, [name]: event.target.value }));

  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const body = {
        googleClientId: form.googleClientId,
        googleClientSecret: form.googleClientSecret,
        adminEmails: form.adminEmails,
        domain: form.domain,
      };
      if (form.discordWebhookUrl.trim()) body.discordWebhookUrl = form.discordWebhookUrl;
      const view = await api.put('/api/setup/settings', body, { headers });
      setForm((prev) => ({ ...prev, googleClientSecret: '', discordWebhookUrl: '' }));
      onSaved(view);
    } catch (error) {
      if (error.code === 'VALIDATION_ERROR') setErrors(error.fields);
      else setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function clearWebhook() {
    try {
      onSaved(await api.put('/api/setup/settings', { discordWebhookUrl: '' }, { headers }));
    } catch (error) {
      setMessage(error.message);
    }
  }

  return (
    <form className="stack" onSubmit={save} noValidate>
      <section className="sheet stack" aria-labelledby="google-title">
        <h2 className="section-title" id="google-title">
          1. Google 로그인 연결
        </h2>
        <ol className="guidelines">
          <li>
            <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">
              Google Cloud 콘솔의 클라이언트 화면
            </a>
            에서 프로젝트를 고르거나 새로 만듭니다. 처음이면 &lsquo;브랜딩&rsquo;에 앱 이름(UniWiki)과 지원 이메일을 넣고, &lsquo;대상&rsquo;을 외부로 둡니다.
          </li>
          <li>&lsquo;클라이언트 만들기&rsquo; → 유형 &lsquo;웹 애플리케이션&rsquo;을 고르고 아래 두 값을 그대로 붙여 넣습니다.</li>
          <li>만들어진 클라이언트 ID와 클라이언트 보안 비밀을 아래 칸에 넣고 저장합니다.</li>
          <li>모두 확인했으면 Google 콘솔의 &lsquo;대상&rsquo;에서 앱을 게시(프로덕션)합니다. 게시 전에는 테스트 사용자로 등록한 계정만 로그인할 수 있습니다.</li>
        </ol>
        <CopyField label="승인된 JavaScript 원본" value={initial.origin} />
        <CopyField label="승인된 리디렉션 URI" value={initial.redirectUri} />
        <div className="field">
          <label htmlFor="google-client-id">클라이언트 ID</label>
          <input
            id="google-client-id"
            className="input"
            value={form.googleClientId}
            onChange={set('googleClientId')}
            placeholder="1234567890-abc.apps.googleusercontent.com"
            aria-invalid={Boolean(errors.googleClientId)}
            autoComplete="off"
          />
          <FieldError message={errors.googleClientId} />
        </div>
        <div className="field">
          <label htmlFor="google-client-secret">클라이언트 보안 비밀</label>
          <input
            id="google-client-secret"
            className="input"
            type="password"
            value={form.googleClientSecret}
            onChange={set('googleClientSecret')}
            placeholder={initial.googleClientSecretSet ? '저장되어 있음 — 바꿀 때만 입력' : 'GOCSPX-…'}
            aria-invalid={Boolean(errors.googleClientSecret)}
            autoComplete="off"
          />
          <FieldError message={errors.googleClientSecret} />
        </div>
      </section>

      <section className="sheet stack" aria-labelledby="admins-title">
        <h2 className="section-title" id="admins-title">
          2. 운영자
        </h2>
        <div className="field">
          <label htmlFor="admin-emails">운영자 Google 이메일</label>
          <textarea
            id="admin-emails"
            className="textarea"
            rows={2}
            value={form.adminEmails}
            onChange={set('adminEmails')}
            placeholder="me@gmail.com, teammate@gmail.com"
            aria-invalid={Boolean(errors.adminEmails)}
            aria-describedby="admin-emails-hint"
          />
          <p className="field__hint" id="admin-emails-hint">
            쉼표로 여러 명을 넣을 수 있습니다. 이 이메일의 Google 계정으로 가입·로그인하면 운영자가 됩니다. 운영자는 본인 인증 신청을 심사할 수 없으니 두
            명 이상을 권장합니다.
          </p>
          <FieldError message={errors.adminEmails} />
        </div>
      </section>

      <section className="sheet stack" aria-labelledby="optional-title">
        <h2 className="section-title" id="optional-title">
          3. 선택 항목
        </h2>
        <div className="field">
          <label htmlFor="domain">도메인</label>
          <input
            id="domain"
            className="input"
            value={form.domain}
            onChange={set('domain')}
            placeholder={initial.domain?.current}
            aria-invalid={Boolean(errors.domain)}
            aria-describedby="domain-hint"
            autoComplete="off"
          />
          <p className="field__hint" id="domain-hint">
            지금 주소는 {initial.domain?.current}입니다. 산 도메인을 쓰려면 DNS의 A 레코드를 이 서버 IP로 지정한 뒤 여기에 넣으세요. 서버가 인증서를 받고
            주소를 바꿉니다(몇 분 걸림). 주소가 바뀌면 Google 클라이언트에 새 원본·리디렉션 URI도 추가해야 합니다.
          </p>
          {initial.domain?.pending && <p className="notice">{initial.domain.requested}로 바꾸는 중입니다. DNS가 반영되면 자동으로 바뀝니다.</p>}
          <FieldError message={errors.domain} />
        </div>
        <div className="field">
          <label htmlFor="discord">디스코드 경보 웹훅</label>
          <input
            id="discord"
            className="input"
            type="password"
            value={form.discordWebhookUrl}
            onChange={set('discordWebhookUrl')}
            placeholder={initial.discordWebhookSet ? '저장되어 있음 — 바꿀 때만 입력' : 'https://discord.com/api/webhooks/…'}
            aria-invalid={Boolean(errors.discordWebhookUrl)}
            autoComplete="off"
          />
          <p className="field__hint">디스크 부족, 백업·로그 이관 실패, 자동 배포 결과를 이 채널로 보냅니다. 비워 두면 서버 시스템 로그에만 남습니다.</p>
          {initial.discordWebhookSet && (
            <button type="button" className="btn btn--small btn--quiet" onClick={clearWebhook}>
              웹훅 지우기
            </button>
          )}
          <FieldError message={errors.discordWebhookUrl} />
        </div>
      </section>

      {message && (
        <p className="notice notice--error" role="alert">
          {message}
        </p>
      )}
      <div className="btn-row">
        <button className="btn btn--primary" type="submit" disabled={busy}>
          {busy ? '저장하는 중…' : '설정 저장'}
        </button>
      </div>
    </form>
  );
}
