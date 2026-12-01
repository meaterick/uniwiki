// Google 로그인(OpenID Connect, Authorization Code + PKCE).
// ID 토큰은 Google 토큰 엔드포인트에서 TLS로 직접 받으므로 서명 대신 TLS 서버 검증으로 발급자를 확인한다
// (OpenID Connect Core 1.0 §3.1.3.7-6). 대신 iss·aud·exp·nonce·email_verified는 반드시 검사한다.
import crypto from 'node:crypto';

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export const pkceChallenge = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');

function decodeJwtPayload(jwt) {
  const parts = String(jwt).split('.');
  if (parts.length !== 3) throw new Error('ID 토큰 형식 오류');
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

/**
 * @param {() => { clientId: string, clientSecret: string, redirectUri: string }} readConfig
 *   매번 최신 값을 돌려주는 함수(웹 설정 화면에서 바꾸면 재시작 없이 반영된다)
 */
export function createGoogleClient(readConfig, { fetchImpl = fetch } = {}) {
  return {
    get configured() {
      const googleConfig = readConfig();
      return Boolean(googleConfig.clientId && googleConfig.clientSecret);
    },

    authorizationUrl({ state, nonce, codeVerifier }) {
      const googleConfig = readConfig();
      const url = new URL(AUTHORIZE_URL);
      url.search = new URLSearchParams({
        client_id: googleConfig.clientId,
        redirect_uri: googleConfig.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: pkceChallenge(codeVerifier),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString();
      return url.toString();
    },

    /** 인가 코드를 교환하고 검증된 사용자 정보를 돌려준다. */
    async exchangeCode({ code, codeVerifier, nonce }) {
      const googleConfig = readConfig();
      const response = await fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: googleConfig.clientId,
          client_secret: googleConfig.clientSecret,
          redirect_uri: googleConfig.redirectUri,
          grant_type: 'authorization_code',
          code_verifier: codeVerifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`Google 토큰 교환 실패: HTTP ${response.status}`);
      const body = await response.json();
      return verifyIdTokenClaims(decodeJwtPayload(body.id_token), { clientId: googleConfig.clientId, nonce });
    },
  };
}

export function verifyIdTokenClaims(claims, { clientId, nonce, now = Date.now() }) {
  if (!ISSUERS.has(claims.iss)) throw new Error('ID 토큰 발급자 불일치');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(clientId)) throw new Error('ID 토큰 대상 불일치');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < now - 60_000) throw new Error('ID 토큰 만료');
  if (!nonce || claims.nonce !== nonce) throw new Error('ID 토큰 nonce 불일치');
  if (!claims.sub) throw new Error('ID 토큰 sub 없음');
  if (!claims.email || claims.email_verified !== true) {
    const error = new Error('확인된 이메일이 없는 Google 계정');
    error.code = 'EMAIL_NOT_VERIFIED';
    throw error;
  }
  return {
    subject: String(claims.sub),
    email: String(claims.email),
    name: claims.name ? String(claims.name) : null,
  };
}
