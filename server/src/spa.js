// 빌드한 React 앱(web/dist)을 내보낸다. 문서·대학 주소는 링크 미리보기(카카오톡 등)를 위해
// 서버에서 <title>과 Open Graph 태그를 넣어 준다. 공개 내용만 넣는다.
import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { summarize, normalizeTitle, validateTitle, documentPath, universityPath } from '@uniwiki/shared';

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

async function metaFor(ctx, pathname) {
  const site = ctx.config.siteName;
  const defaults = {
    status: 200,
    title: `${site} — 대학 생활 위키`,
    description: '학생들이 함께 만드는 대학별 학교생활 정보 위키',
    canonical: pathname === '/' ? '/' : null,
  };
  const universityMatch = /^\/u\/([^/]+)(?:\/w\/([^/]+))?\/?$/.exec(pathname);
  if (!universityMatch) return defaults;
  const slug = safeDecode(universityMatch[1]);
  const [universities] = await ctx.pool.query('SELECT id, slug, name, tagline FROM universities WHERE slug = ? AND is_active = 1', [slug]);
  const university = universities[0];
  if (!university) return { ...defaults, status: 404 };
  if (!universityMatch[2]) {
    return {
      status: 200,
      title: `${university.name} | ${site}`,
      description: university.tagline || `${university.name} 학생들이 함께 정리하는 학교생활 정보`,
      canonical: universityPath(university.slug),
    };
  }
  const title = normalizeTitle(safeDecode(universityMatch[2]) ?? '');
  if (validateTitle(title)) return { ...defaults, status: 404 };
  const [rows] = await ctx.pool.query(
    `SELECT d.title, r.markdown FROM documents d
       JOIN document_revisions r ON r.id = d.public_revision_id
      WHERE d.university_id = ? AND d.slug = ? AND d.status = 'ACTIVE' AND r.visibility = 'PUBLIC' AND r.is_hidden = 0`,
    [university.id, title],
  );
  const doc = rows[0];
  if (!doc) return { ...defaults, status: 404, title: `${title} - ${university.name} | ${site}` };
  return {
    status: 200,
    title: `${doc.title} - ${university.name} | ${site}`,
    description: summarize(doc.markdown, 150) || `${university.name}의 ${doc.title} 문서`,
    canonical: documentPath(university.slug, doc.title),
  };
}

function render(template, meta, origin) {
  const tags = [
    `<meta name="description" content="${escapeHtml(meta.description)}">`,
    `<meta property="og:site_name" content="UniWiki">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}">`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}">`,
    ...(meta.canonical
      ? [
          `<link rel="canonical" href="${escapeHtml(origin + meta.canonical)}">`,
          `<meta property="og:url" content="${escapeHtml(origin + meta.canonical)}">`,
        ]
      : []),
    ...(meta.status === 404 ? ['<meta name="robots" content="noindex">'] : []),
  ].join('\n    ');
  return template
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(meta.title)}</title>`)
    .replace('<!--app-head-->', tags);
}

export function spaRoutes(ctx) {
  const router = Router();
  const dist = ctx.config.webDistDir;
  const indexFile = path.join(dist, 'index.html');
  let template = null;
  const loadTemplate = () => {
    if (template && ctx.config.isProduction) return template;
    template = fs.existsSync(indexFile) ? fs.readFileSync(indexFile, 'utf8') : null;
    return template;
  };

  // 운영에서는 Nginx가 /assets를 직접 내보낸다. Node만으로 띄운 경우를 위한 대비.
  router.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  router.use(express.static(dist, { index: false, maxAge: '1h' }));

  router.get(/^\/(?!api(?:\/|$)).*/, async (req, res, next) => {
    const html = loadTemplate();
    if (!html) {
      return res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send('프론트엔드 빌드가 없습니다. 개발 중이면 http://localhost:5173 을 여세요(npm run dev). 운영은 npm run build 후 재시작.');
    }
    let meta;
    try {
      meta = await metaFor(ctx, req.path);
    } catch (error) {
      return next(error);
    }
    res.status(meta.status).set('Cache-Control', 'no-cache').type('html').send(render(html, meta, ctx.config.siteOrigin));
  });
  return router;
}
