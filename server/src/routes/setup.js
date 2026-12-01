// 웹 설정 API. 서버에 접속하지 않고 Google 로그인·운영자·경보·도메인을 정할 수 있게 한다.
// 권한: 설치 때 만든 설정 토큰(X-Setup-Token 헤더) 또는 운영자 로그인.
// 운영(NODE_ENV=production)에서는 HTTPS 연결에서만 받는다.
import crypto from 'node:crypto';
import { Router } from 'express';
import { AppError, FieldErrors, authRequired, conflict, forbidden, notFound } from '../errors.js';
import { idParam } from '../http.js';
import { limiter } from '../middleware.js';
import { adminEmailsFrom, effectiveGoogleConfig } from '../settings.js';
import { normalizeEmail } from '../services/accounts.js';
import { recordAudit } from '../services/audit.js';

const DOMAIN_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DISCORD_WEBHOOK_PATTERN = /^https:\/\/(?:discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[\w-]+$/;
const GOOGLE_CLIENT_ID_PATTERN = /^[\w-]+\.apps\.googleusercontent\.com$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function setupRoutes(ctx) {
  const router = Router();
  const { config, settings, pool } = ctx;
  const setupLimiter = limiter(ctx, { name: 'setup', windowMs: 15 * 60 * 1000, limit: 60 });

  function tokenMatches(provided) {
    if (!config.setupToken || typeof provided !== 'string') return false;
    const given = Buffer.from(provided);
    const expected = Buffer.from(config.setupToken);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  }

  function authorize(req) {
    if (config.setupRequiresHttps && !req.secure) {
      throw new AppError(403, 'HTTPS_REQUIRED', 'HTTPS 연결에서만 설정할 수 있습니다. 인증서 발급이 끝나면 https:// 주소로 다시 여세요.');
    }
    if (req.viewer?.isAdmin) return { actorId: req.viewer.id, via: 'admin' };
    const token = req.get('x-setup-token');
    if (tokenMatches(token)) return { actorId: null, via: 'setup-token' };
    if (!token && !req.viewer) throw authRequired();
    throw forbidden('SETUP_FORBIDDEN', '설정 토큰이 맞지 않습니다. 설치 결과에 나온 설정 링크를 다시 확인해 주세요.');
  }

  async function activeAdmins() {
    const [rows] = await pool.query(
      "SELECT id, nickname, email FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE' ORDER BY id",
    );
    return rows;
  }

  function publicState() {
    const google = effectiveGoogleConfig(config, settings);
    const requested = settings.get().domain ?? null;
    const current = new URL(config.siteOrigin).hostname;
    return {
      googleConfigured: Boolean(google.clientId && google.clientSecret),
      origin: config.siteOrigin,
      redirectUri: google.redirectUri,
      https: config.siteOrigin.startsWith('https://'),
      domain: { current, requested, pending: Boolean(requested && requested !== current) },
      setupTokenEnabled: Boolean(config.setupToken),
    };
  }

  async function settingsView() {
    const values = settings.get();
    const google = effectiveGoogleConfig(config, settings);
    return {
      ...publicState(),
      googleClientId: google.clientId || '',
      googleClientSecretSet: Boolean(google.clientSecret),
      adminEmails: adminEmailsFrom(settings),
      admins: await activeAdmins(),
      discordWebhookSet: Boolean(values.discordWebhookUrl),
      updatedAt: values.updatedAt ?? null,
    };
  }

  // 누구나 볼 수 있는 상태(비밀값 없음). 로그인 화면이 '아직 설정 전' 안내에 쓴다.
  router.get('/setup/status', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const hasAdmin = (await activeAdmins()).length > 0;
    const state = publicState();
    res.json({ ...state, hasAdmin, setupRequired: !state.googleConfigured || !hasAdmin });
  });

  router.get('/setup/settings', setupLimiter, async (req, res) => {
    authorize(req);
    res.set('Cache-Control', 'no-store');
    res.json(await settingsView());
  });

  router.put('/setup/settings', setupLimiter, async (req, res) => {
    const auth = authorize(req);
    const body = req.body ?? {};
    const errors = new FieldErrors();
    const patch = {};

    if (body.googleClientId !== undefined) {
      const value = String(body.googleClientId).trim();
      if (value && !GOOGLE_CLIENT_ID_PATTERN.test(value)) {
        errors.add('googleClientId', '클라이언트 ID는 "….apps.googleusercontent.com" 형식입니다.');
      }
      patch.googleClientId = value || null;
    }
    // 보안 비밀은 빈 값이면 기존 값을 그대로 둔다(화면에 다시 보여 주지 않기 때문).
    if (typeof body.googleClientSecret === 'string' && body.googleClientSecret.trim()) {
      const value = body.googleClientSecret.trim();
      if (value.length < 10 || /\s/.test(value)) errors.add('googleClientSecret', '클라이언트 보안 비밀을 다시 확인해 주세요.');
      patch.googleClientSecret = value;
    }
    if (body.adminEmails !== undefined) {
      const list = Array.isArray(body.adminEmails) ? body.adminEmails : String(body.adminEmails).split(/[\s,;]+/);
      const emails = [...new Set(list.map((email) => normalizeEmail(email)).filter(Boolean))];
      const invalid = emails.filter((email) => !EMAIL_PATTERN.test(email));
      if (invalid.length) errors.add('adminEmails', `이메일 형식이 아닙니다: ${invalid.join(', ')}`);
      else if (emails.length > 20) errors.add('adminEmails', '운영자 이메일은 20개까지 넣을 수 있습니다.');
      patch.adminEmails = emails;
    }
    if (body.discordWebhookUrl !== undefined) {
      const value = String(body.discordWebhookUrl).trim();
      if (value && !DISCORD_WEBHOOK_PATTERN.test(value)) {
        errors.add('discordWebhookUrl', '디스코드 웹훅 주소(https://discord.com/api/webhooks/…)를 넣어 주세요.');
      }
      patch.discordWebhookUrl = value || null;
    }
    if (body.domain !== undefined) {
      const value = String(body.domain).trim().toLowerCase().replace(/\.$/, '');
      if (value && !DOMAIN_PATTERN.test(value)) errors.add('domain', '도메인 형식이 아닙니다. 예: uniwiki.kr');
      patch.domain = value || null;
    }
    errors.throwIfAny();
    if (!Object.keys(patch).length) return res.json(await settingsView());

    settings.update(patch);
    if (patch.adminEmails?.length) {
      // 이미 가입한 회원은 바로 운영자가 된다. 아직 가입 전이면 가입하는 순간 운영자가 된다.
      const [targets] = await pool.query(
        "SELECT id FROM users WHERE normalized_email IN (?) AND status = 'ACTIVE' AND role <> 'ADMIN'",
        [patch.adminEmails],
      );
      for (const { id } of targets) {
        await pool.query("UPDATE users SET role = 'ADMIN' WHERE id = ?", [id]);
        await recordAudit(pool, ctx.loggers?.audit, {
          actorId: auth.actorId,
          type: 'ADMIN_GRANTED',
          targetType: 'user',
          targetId: id,
          metadata: { via: 'adminEmails' },
        });
      }
    }
    await recordAudit(pool, ctx.loggers?.audit, {
      actorId: auth.actorId,
      type: 'SETTINGS_UPDATED',
      targetType: 'settings',
      metadata: { fields: Object.keys(patch), via: auth.via },
    });
    return res.json(await settingsView());
  });

  // 운영자 권한 회수. 마지막 운영자는 회수할 수 없다. 운영자 이메일 목록에서도 빼서 다시 생기지 않게 한다.
  router.delete('/setup/admins/:userId', setupLimiter, async (req, res) => {
    const auth = authorize(req);
    const userId = idParam(req.params.userId);
    const admins = await activeAdmins();
    const target = admins.find((admin) => admin.id === userId);
    if (!target) throw notFound('운영자를 찾을 수 없습니다.');
    if (admins.length <= 1) throw conflict('LAST_ADMIN', null, '마지막 운영자는 회수할 수 없습니다. 다른 운영자를 먼저 지정하세요.');
    await pool.query("UPDATE users SET role = 'USER' WHERE id = ?", [userId]);
    const remaining = adminEmailsFrom(settings).filter((email) => email !== normalizeEmail(target.email));
    settings.update({ adminEmails: remaining });
    await recordAudit(pool, ctx.loggers?.audit, {
      actorId: auth.actorId,
      type: 'ADMIN_REVOKED',
      targetType: 'user',
      targetId: userId,
      metadata: { via: auth.via },
    });
    res.json(await settingsView());
  });

  return router;
}
