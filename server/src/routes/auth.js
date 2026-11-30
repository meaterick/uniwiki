import crypto from 'node:crypto';
import { Router } from 'express';
import { AppError, notFound } from '../errors.js';
import { limiter, requireLogin } from '../middleware.js';
import {
  cookieOptions,
  createSession,
  destroyAllSessions,
  destroySession,
  parseCookies,
  randomToken,
  sha256,
} from '../services/sessions.js';
import {
  findUserByEmail,
  getMe,
  getSignupTicket,
  registerWithTicket,
  resolveIdentity,
  safeReturnTo,
  updateProfile,
  withdraw,
} from '../services/accounts.js';
import { recordAudit } from '../services/audit.js';

const OAUTH_COOKIE = 'uw_oauth';
const SIGNUP_COOKIE = 'uw_signup';
const OAUTH_FLOW_MS = 10 * 60 * 1000;

export function authRoutes(ctx) {
  const router = Router();
  const { config, pool } = ctx;
  const authLimiter = limiter(ctx, { name: 'auth', windowMs: 15 * 60 * 1000, limit: 30 });

  router.get('/auth/me', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({
      user: req.viewer ? await getMe(pool, req.viewer) : null,
      loginMethods: { google: ctx.google.configured, dev: config.devLogin },
    });
  });

  // Google 로그인 시작: state·PKCE·nonce를 만들고 Google 동의 화면으로 보낸다.
  router.get('/auth/google/start', authLimiter, async (req, res) => {
    if (!ctx.google.configured) throw new AppError(503, 'SERVER_BUSY', 'Google 로그인이 아직 설정되지 않았습니다.');
    const flowToken = randomToken();
    const state = randomToken(24);
    const nonce = randomToken(24);
    const codeVerifier = randomToken(48);
    await pool.query(
      'INSERT INTO oauth_flows (id, state, code_verifier, nonce, return_to, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
      [sha256(flowToken), state, codeVerifier, nonce, safeReturnTo(req.query.returnTo), new Date(Date.now() + OAUTH_FLOW_MS)],
    );
    res.cookie(OAUTH_COOKIE, flowToken, { ...cookieOptions(config, { maxAgeMs: OAUTH_FLOW_MS }), path: '/api/auth' });
    res.redirect(302, ctx.google.authorizationUrl({ state, nonce, codeVerifier }));
  });

  router.get('/auth/google/callback', authLimiter, async (req, res) => {
    const fail = (reason) => res.redirect(302, `/login?error=${encodeURIComponent(reason)}`);
    const flowToken = parseCookies(req.headers.cookie)[OAUTH_COOKIE];
    res.clearCookie(OAUTH_COOKIE, { ...cookieOptions(config), path: '/api/auth' });
    if (!flowToken) return fail('expired');
    const [rows] = await pool.query(
      'SELECT state, code_verifier AS codeVerifier, nonce, return_to AS returnTo, expires_at AS expiresAt FROM oauth_flows WHERE id = ?',
      [sha256(flowToken)],
    );
    await pool.query('DELETE FROM oauth_flows WHERE id = ?', [sha256(flowToken)]);
    const flow = rows[0];
    if (!flow || flow.expiresAt.getTime() < Date.now()) return fail('expired');
    if (req.query.error) return fail('cancelled');
    const state = String(req.query.state ?? '');
    if (state.length !== flow.state.length || !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(flow.state))) {
      return fail('state');
    }
    let identity;
    try {
      identity = await ctx.google.exchangeCode({ code: String(req.query.code ?? ''), codeVerifier: flow.codeVerifier, nonce: flow.nonce });
    } catch (error) {
      ctx.loggers.app.warn({ err: { message: error.message, code: error.code } }, 'Google 로그인 실패');
      return fail(error.code === 'EMAIL_NOT_VERIFIED' ? 'email_unverified' : 'google');
    }
    const outcome = await resolveIdentity(ctx, { provider: 'GOOGLE', ...identity, returnTo: flow.returnTo });
    if (outcome.kind === 'email_in_use') return fail('email_in_use');
    if (outcome.kind === 'signup') {
      res.cookie(SIGNUP_COOKIE, outcome.ticket, { ...cookieOptions(config, { maxAgeMs: 30 * 60 * 1000 }), path: '/api/auth' });
      return res.redirect(302, '/signup');
    }
    await createSession(pool, config, res, outcome.userId, req.get('user-agent'));
    return res.redirect(302, safeReturnTo(flow.returnTo));
  });

  // 로컬 개발용 로그인(DEV_LOGIN=true). Google 대신 이메일만으로 같은 가입 절차를 밟는다.
  router.post('/auth/dev-login', authLimiter, async (req, res) => {
    if (!config.devLogin) throw notFound();
    const email = String(req.body?.email ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
      throw new AppError(422, 'VALIDATION_ERROR', null, { fields: { email: '이메일 형식이 아닙니다.' } });
    }
    const outcome = await resolveIdentity(ctx, {
      provider: 'DEV',
      subject: email.toLowerCase(),
      email,
      name: req.body?.name ?? null,
      returnTo: req.body?.returnTo,
    });
    if (outcome.kind === 'email_in_use') {
      const userId = await findUserByEmail(pool, email);
      await createSession(pool, config, res, userId, req.get('user-agent'));
      return res.json({ status: 'LOGGED_IN' });
    }
    if (outcome.kind === 'signup') {
      res.cookie(SIGNUP_COOKIE, outcome.ticket, { ...cookieOptions(config, { maxAgeMs: 30 * 60 * 1000 }), path: '/api/auth' });
      return res.json({ status: 'SIGNUP_REQUIRED' });
    }
    await createSession(pool, config, res, outcome.userId, req.get('user-agent'));
    return res.json({ status: 'LOGGED_IN' });
  });

  router.get('/auth/signup-ticket', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const ticket = await getSignupTicket(pool, parseCookies(req.headers.cookie)[SIGNUP_COOKIE]);
    if (!ticket) throw new AppError(404, 'SIGNUP_TICKET_INVALID');
    res.json({ email: ticket.email, nameHint: ticket.nameHint });
  });

  router.post('/auth/register', authLimiter, async (req, res) => {
    const ticket = parseCookies(req.headers.cookie)[SIGNUP_COOKIE];
    const { userId, returnTo } = await registerWithTicket(ctx, ticket, req.body);
    res.clearCookie(SIGNUP_COOKIE, { ...cookieOptions(config), path: '/api/auth' });
    await createSession(pool, config, res, userId, req.get('user-agent'));
    res.status(201).json({ userId, returnTo });
  });

  router.post('/auth/logout', async (req, res) => {
    await destroySession(pool, config, req, res);
    if (req.viewer) {
      await recordAudit(pool, ctx.loggers.audit, { actorId: req.viewer.id, type: 'LOGOUT', targetType: 'user', targetId: req.viewer.id });
    }
    res.status(204).end();
  });

  router.post('/auth/logout-all', requireLogin, async (req, res) => {
    await destroyAllSessions(pool, req.viewer.id);
    await destroySession(pool, config, req, res);
    await recordAudit(pool, ctx.loggers.audit, { actorId: req.viewer.id, type: 'LOGOUT_ALL', targetType: 'user', targetId: req.viewer.id });
    res.status(204).end();
  });

  router.patch('/me', requireLogin, async (req, res) => {
    await updateProfile(ctx, req.viewer, req.body);
    res.json({ ok: true });
  });

  router.delete('/me', requireLogin, async (req, res) => {
    await withdraw(ctx, req.viewer, req.body);
    res.clearCookie(config.session.cookieName, cookieOptions(config));
    res.status(204).end();
  });

  return router;
}
