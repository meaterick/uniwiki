// 문서 보기와 편집 미리보기가 함께 쓰는 렌더러.
// @uniwiki/shared의 renderMarkdown(서버와 같은 규칙) → sanitizeRenderedHtml(DOMPurify) 순서로 처리한다.
import { useMemo } from 'react';
import DOMPurify from 'dompurify';
import { renderMarkdown, sanitizeRenderedHtml } from '@uniwiki/shared';

export function useRenderedMarkdown(markdown, universitySlug) {
  return useMemo(() => {
    const { html, headings } = renderMarkdown(markdown ?? '', { universitySlug });
    return { html: sanitizeRenderedHtml(DOMPurify, html), headings };
  }, [markdown, universitySlug]);
}

export function MarkdownView({ markdown, universitySlug, rendered }) {
  const own = useRenderedMarkdown(rendered ? '' : markdown, universitySlug);
  const html = rendered?.html ?? own.html;
  // eslint-disable-next-line react/no-danger -- 같은 규칙으로 렌더링·정화한 HTML
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function TableOfContents({ headings }) {
  if (!headings?.length || headings.length < 2) return null;
  return (
    <nav className="aside-box toc-box" aria-labelledby="toc-title">
      <h2 id="toc-title">목차</h2>
      <ol className="toc">
        {headings.map((h) => (
          <li key={h.id} className={`toc--${h.level}`}>
            <a href={`#${h.id}`}>{h.text}</a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
