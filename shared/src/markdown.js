// UniWiki Markdown 규칙. 문서 보기와 편집 미리보기, 서버의 검색 텍스트·첨부 추출이
// 모두 이 모듈 하나를 쓰므로 렌더링·정화 규칙이 같다(W-02).
//
// - 원문 HTML은 허용하지 않는다(html: false → 모두 이스케이프).
// - 링크는 http(s)·mailto·사이트 내부 경로·앵커만 허용한다.
// - 이미지는 서버에 올린 처리본(/api/media/{id})만 표시한다. 외부 이미지는 링크로 바꾼다.
// - 영상은 YouTube만 임베드한다. 주소만 단독으로 쓴 문단이나 ![설명](영상 주소) 형식을 쓴다.
// - [[문서 제목]] / [[문서 제목|보일 글자]] 는 같은 대학의 문서 링크가 된다.
// - 목록 항목을 [ ] / [x] 로 시작하면 할 일 목록(체크 상자)이 된다.
import MarkdownIt from 'markdown-it';
import { normalizeTitle, validateTitle, documentPath } from './title.js';
import { parseVideoUrl, videoEmbedUrl } from './video.js';

export const MEDIA_SRC_PATTERN = /^\/api\/media\/(\d{1,15})$/;
const EXTERNAL_REL = 'nofollow ugc noopener noreferrer';

export function mediaUrl(id) {
  return `/api/media/${id}`;
}

/** 문서에 링크로 남길 수 있는 주소인지(http(s)·mailto·사이트 내부 경로·앵커). */
export function isAllowedLink(url) {
  const value = String(url).trim().toLowerCase();
  if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('mailto:')) {
    return true;
  }
  if (value.startsWith('#')) return true;
  // 사이트 내부 경로만. //host, /\host 같은 프로토콜 상대 주소는 막는다.
  return /^\/(?![/\\]|%5c)/.test(value);
}

function slugifyHeading(text) {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
}

function wikilinkRule(state, silent) {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x5b || state.src.charCodeAt(start + 1) !== 0x5b) return false;
  const end = state.src.indexOf(']]', start + 2);
  if (end < 0 || end > state.posMax) return false;
  const inner = state.src.slice(start + 2, end);
  if (!inner || inner.includes('\n') || inner.includes('[')) return false;
  const pipe = inner.indexOf('|');
  const title = normalizeTitle(pipe >= 0 ? inner.slice(0, pipe) : inner);
  if (validateTitle(title)) return false;
  const label = (pipe >= 0 ? inner.slice(pipe + 1).trim() : '') || title;

  if (!silent) {
    const universitySlug = state.env?.universitySlug;
    // 편집기 변환(keepWikilinks)에서는 대학 주소 없이도 문서 링크 구조를 남긴다.
    if (universitySlug || state.env?.keepWikilinks) {
      const open = state.push('link_open', 'a', 1);
      open.attrs = [
        ['href', universitySlug ? documentPath(universitySlug, title) : '#'],
        ['class', 'wikilink'],
      ];
      open.markup = 'wikilink';
      open.meta = { title, label };
      const text = state.push('text', '', 0);
      text.content = label;
      state.push('link_close', 'a', -1);
    } else {
      const text = state.push('text', '', 0);
      text.content = label;
    }
  }
  state.pos = end + 2;
  return true;
}

// 영상 주소 하나만 있는 문단을 임베드 블록으로 바꾼다.
function videoEmbedRule(state) {
  const tokens = state.tokens;
  for (let i = 0; i + 2 < tokens.length; i++) {
    if (
      tokens[i].type !== 'paragraph_open' ||
      tokens[i + 1].type !== 'inline' ||
      tokens[i + 2].type !== 'paragraph_close'
    ) {
      continue;
    }
    const children = (tokens[i + 1].children ?? []).filter(
      (child) => !(child.type === 'text' && child.content.trim() === '') && child.type !== 'softbreak',
    );
    if (
      children.length !== 3 ||
      children[0].type !== 'link_open' ||
      children[2].type !== 'link_close' ||
      (children[0].markup !== 'linkify' && children[0].markup !== 'autolink')
    ) {
      continue;
    }
    const href = children[0].attrGet('href');
    const video = parseVideoUrl(href);
    if (!video) continue;
    const embed = new state.Token('video_embed', 'div', 0);
    embed.block = true;
    embed.meta = { ...video, url: href };
    embed.map = tokens[i].map;
    tokens.splice(i, 3, embed);
  }
}

// 할 일 목록(GFM): 목록 항목이 [ ] 또는 [x]로 시작하면 체크 상자를 붙인다. 문서에서는 읽기 전용이다.
// 원문 기준으로 판단하므로 \[ \] 처럼 역슬래시를 붙인 것은 글자 그대로 둔다.
const TASK_MARKER = /^\[([ xX])\](?=\s|$)/;

function taskListRule(state) {
  const { tokens } = state;
  for (let i = 2; i < tokens.length; i++) {
    const inline = tokens[i];
    if (inline.type !== 'inline' || tokens[i - 1].type !== 'paragraph_open' || tokens[i - 2].type !== 'list_item_open') continue;
    const match = TASK_MARKER.exec(inline.content);
    const first = inline.children?.[0];
    if (!match || first?.type !== 'text' || !first.content.startsWith(match[0])) continue;
    first.content = first.content.slice(match[0].length).replace(/^[ \t]/, '');
    const checked = match[1] !== ' ';
    const box = new state.Token('task_checkbox', 'input', 0);
    box.meta = { checked };
    inline.children.unshift(box);
    const item = tokens[i - 2];
    item.attrJoin('class', 'task-list-item');
    item.meta = { ...(item.meta ?? {}), task: checked ? 'x' : ' ' };
    for (let j = i - 3; j >= 0; j--) {
      const list = tokens[j];
      if ((list.type === 'bullet_list_open' || list.type === 'ordered_list_open') && list.level === item.level - 1) {
        if (!(list.attrGet('class') ?? '').includes('contains-task-list')) list.attrJoin('class', 'contains-task-list');
        break;
      }
    }
  }
}

function headingIdRule(state) {
  const used = new Map();
  const headings = [];
  for (let i = 0; i < state.tokens.length; i++) {
    const token = state.tokens[i];
    if (token.type !== 'heading_open') continue;
    const inline = state.tokens[i + 1];
    const text = (inline?.children ?? [])
      .filter((child) => child.type === 'text' || child.type === 'code_inline')
      .map((child) => child.content)
      .join('')
      .trim();
    const base = `h-${slugifyHeading(text) || 'section'}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    const id = count === 0 ? base : `${base}-${count}`;
    token.attrSet('id', id);
    headings.push({ level: Number(token.tag.slice(1)), text, id });
  }
  if (state.env) state.env.headings = headings;
}

function videoIframe(video, title, escapeHtml) {
  return (
    `<iframe src="${escapeHtml(videoEmbedUrl(video))}" title="${escapeHtml(title || 'YouTube 동영상')}"` +
    ' loading="lazy" referrerpolicy="strict-origin-when-cross-origin"' +
    ' allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"' +
    ' allowfullscreen></iframe>'
  );
}

function createMarkdown() {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    typographer: false,
  });
  const { escapeHtml } = md.utils;

  md.validateLink = isAllowedLink;
  md.inline.ruler.before('link', 'wikilink', wikilinkRule);
  md.core.ruler.push('task_lists', taskListRule);
  md.core.ruler.push('video_embed', videoEmbedRule);
  md.core.ruler.push('heading_ids', headingIdRule);

  md.renderer.rules.video_embed = (tokens, idx) =>
    `<div class="video-embed">${videoIframe(tokens[idx].meta, null, escapeHtml)}</div>\n`;

  md.renderer.rules.task_checkbox = (tokens, idx) =>
    `<input type="checkbox" class="task-list-item-checkbox" disabled${tokens[idx].meta?.checked ? ' checked' : ''}>`;

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const src = token.attrGet('src') || '';
    const alt = self.renderInlineAsText(token.children ?? [], options, env);
    if (MEDIA_SRC_PATTERN.test(src)) {
      const title = token.attrGet('title');
      return (
        `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"` +
        (title ? ` title="${escapeHtml(title)}"` : '') +
        ' loading="lazy" decoding="async" class="md-image">'
      );
    }
    const video = parseVideoUrl(src);
    if (video) return `<span class="video-embed">${videoIframe(video, alt, escapeHtml)}</span>`;
    if (/^https?:\/\//i.test(src)) {
      // 외부 이미지는 불러오지 않고(추적·핫링크 방지) 링크로만 보여 준다.
      return `<a href="${escapeHtml(src)}" target="_blank" rel="${EXTERNAL_REL}">${escapeHtml(alt || src)}</a>`;
    }
    return escapeHtml(alt);
  };

  const renderToken = (tokens, idx, options, env, self) => self.renderToken(tokens, idx, options);
  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const href = token.attrGet('href') || '';
    if (/^https?:\/\//i.test(href)) {
      token.attrSet('target', '_blank');
      token.attrSet('rel', EXTERNAL_REL);
    }
    return renderToken(tokens, idx, options, env, self);
  };

  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n';
  md.renderer.rules.table_close = () => '</table></div>\n';
  // 표 정렬은 style 속성 대신 클래스로 표현해 정화 규칙에서 style을 허용하지 않는다.
  const alignToClass = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const style = token.attrGet('style');
    if (style) {
      const match = /text-align:(left|center|right)/.exec(style);
      token.attrs = (token.attrs ?? []).filter(([name]) => name !== 'style');
      if (match) token.attrSet('class', `align-${match[1]}`);
    }
    return renderToken(tokens, idx, options, env, self);
  };
  md.renderer.rules.th_open = alignToClass;
  md.renderer.rules.td_open = alignToClass;

  return md;
}

const md = createMarkdown();

/**
 * Markdown을 HTML로 렌더링한다. 브라우저에서는 결과를 반드시 sanitizeRenderedHtml로 한 번 더 정화한다.
 * @param {string} markdown
 * @param {{ universitySlug?: string }} [options]
 * @returns {{ html: string, headings: { level: number, text: string, id: string }[] }}
 */
export function renderMarkdown(markdown, options = {}) {
  const env = { universitySlug: options.universitySlug ?? null };
  const html = md.render(String(markdown ?? ''), env);
  return { html, headings: env.headings ?? [] };
}

/**
 * markdown-it 토큰(블록 + inline children). 편집기 변환에서 쓴다.
 * env.keepWikilinks가 참이면 [[문서]]를 link 토큰(meta: { title, label })으로 남긴다.
 */
export function parseMarkdownTokens(markdown, env = {}) {
  return md.parse(String(markdown ?? ''), { universitySlug: null, ...env });
}

/** 한 줄(문단 안쪽) Markdown의 inline 토큰 */
export function parseInlineTokens(text, env = {}) {
  const [inline] = md.parseInline(String(text ?? ''), { universitySlug: null, ...env });
  return inline?.children ?? [];
}

/**
 * 글자 전체가 자동 링크 하나로 바뀌면 그 주소(정규화된 href)를, 아니면 null.
 * 예: "https://a.com" → "https://a.com", "a.com" → "http://a.com"
 */
export function wholeTextAutolink(text) {
  const value = String(text ?? '');
  if (!value || !md.linkify.test(value)) return null;
  const matches = md.linkify.match(value);
  if (!matches || matches.length !== 1) return null;
  const [match] = matches;
  if (match.index !== 0 || match.lastIndex !== value.length) return null;
  const href = md.normalizeLink(match.url);
  return md.validateLink(href) ? href : null;
}

/** 링크 주소를 렌더링 때와 같은 형태(퍼센트 인코딩·퓨니코드)로 정규화한다. */
export function normalizeLinkHref(href) {
  return md.normalizeLink(String(href ?? ''));
}

/** 정규화된 링크 주소를 사람이 읽는 형태로 되돌린다(예: %EC%84%9C… → 서…). 다시 정규화하면 같은 주소가 된다. */
export function readableLinkHref(href) {
  const value = String(href ?? '');
  try {
    const readable = md.normalizeLinkText(value);
    return md.normalizeLink(readable) === md.normalizeLink(value) ? readable : value;
  } catch {
    return value;
  }
}

function walkInline(markdown, visit) {
  const tokens = md.parse(String(markdown ?? ''), { universitySlug: null });
  for (const token of tokens) visit(token);
  return tokens;
}

/** 본문에서 실제로 이미지로 표시되는 처리본 이미지 ID 목록(오름차순, 중복 제거). */
export function extractMediaIds(markdown) {
  const ids = new Set();
  walkInline(markdown, (token) => {
    if (token.type !== 'inline') return;
    for (const child of token.children ?? []) {
      if (child.type !== 'image') continue;
      const match = MEDIA_SRC_PATTERN.exec(child.attrGet('src') || '');
      if (match) ids.add(Number(match[1]));
    }
  });
  return [...ids].sort((a, b) => a - b);
}

/** 검색 색인·요약에 쓰는 평문. 링크 주소와 영상 주소는 제외한다. */
export function extractText(markdown) {
  const parts = [];
  walkInline(markdown, (token) => {
    if (token.type === 'inline') {
      let insideAutolink = false;
      for (const child of token.children ?? []) {
        if (child.type === 'link_open') {
          insideAutolink = child.markup === 'linkify' || child.markup === 'autolink';
          continue;
        }
        if (child.type === 'link_close') {
          insideAutolink = false;
          continue;
        }
        if (insideAutolink) continue;
        if (child.type === 'text' || child.type === 'code_inline') parts.push(child.content);
        else if (child.type === 'image') parts.push(child.content);
        else if (child.type === 'softbreak' || child.type === 'hardbreak') parts.push(' ');
      }
      parts.push('\n');
    } else if (token.type === 'fence' || token.type === 'code_block') {
      parts.push(token.content, '\n');
    }
  });
  return parts
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n[\n ]*/g, '\n')
    .trim();
}

/** 문서 요약(검색 결과·링크 미리보기용) */
export function summarize(markdown, maxLength = 150) {
  const text = extractText(markdown).replace(/\s+/g, ' ');
  const chars = [...text];
  return chars.length > maxLength ? `${chars.slice(0, maxLength).join('')}…` : text;
}
