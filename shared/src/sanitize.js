// 브라우저에서 renderMarkdown 결과를 DOM에 넣기 전에 한 번 더 거르는 정화 규칙.
// 문서 보기와 미리보기가 같은 함수(sanitizeRenderedHtml)를 쓴다.
import { YOUTUBE_EMBED_ORIGIN } from './video.js';
import { MEDIA_SRC_PATTERN } from './markdown.js';

export const SANITIZE_CONFIG = {
  ALLOWED_TAGS: [
    'a', 'p', 'br', 'strong', 'em', 's', 'del', 'code', 'pre', 'blockquote',
    'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img', 'div', 'span', 'iframe', 'input',
  ],
  ALLOWED_ATTR: [
    'href', 'title', 'alt', 'src', 'class', 'id', 'target', 'rel', 'loading', 'decoding',
    'start', 'allow', 'allowfullscreen', 'referrerpolicy', 'type', 'checked', 'disabled',
  ],
  ALLOW_DATA_ATTR: false,
  ALLOW_ARIA_ATTR: false,
};

const EXTERNAL_REL = 'nofollow ugc noopener noreferrer';
const installed = new WeakSet();

function installHooks(DOMPurify) {
  if (installed.has(DOMPurify)) return;
  DOMPurify.addHook('uponSanitizeElement', (node, data) => {
    if (data.tagName === 'iframe') {
      const src = node.getAttribute?.('src') || '';
      if (!src.startsWith(`${YOUTUBE_EMBED_ORIGIN}/embed/`)) node.parentNode?.removeChild(node);
    }
    // 입력 요소는 할 일 목록의 읽기 전용 체크 상자만 남긴다.
    if (data.tagName === 'input' && node.getAttribute?.('type') !== 'checkbox') node.parentNode?.removeChild(node);
  });
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A' && node.getAttribute('target') === '_blank') {
      node.setAttribute('rel', EXTERNAL_REL);
    }
    if (node.tagName === 'IMG' && !MEDIA_SRC_PATTERN.test(node.getAttribute('src') || '')) {
      node.removeAttribute('src');
    }
    if (node.tagName === 'INPUT') {
      node.setAttribute('disabled', '');
      for (const name of [...node.getAttributeNames()]) {
        if (!['type', 'class', 'checked', 'disabled'].includes(name)) node.removeAttribute(name);
      }
    }
  });
  installed.add(DOMPurify);
}

/** @param {import('dompurify').DOMPurify} DOMPurify 브라우저의 DOMPurify 인스턴스 */
export function sanitizeRenderedHtml(DOMPurify, html) {
  installHooks(DOMPurify);
  return DOMPurify.sanitize(html, SANITIZE_CONFIG);
}
