// 링크 넣기·고치기. 주소를 비워 두면 같은 대학의 문서 링크([[문서 제목]])로 만든다.
import { useEffect, useRef, useState } from 'react';
import { TITLE_ERROR_MESSAGES, isAllowedLink, normalizeTitle, validateTitle } from '@uniwiki/shared';
import { api } from '../../api.js';
import { Dialog, FieldError } from '../ui.jsx';

/** 입력한 주소를 링크 주소로 다듬는다. 비었으면 '', 쓸 수 없으면 null. 한글 주소는 그대로 둔다. */
export function normalizeHref(input) {
  let value = String(input ?? '').trim();
  if (!value) return '';
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(value)) value = `mailto:${value}`;
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[/#]/.test(value) && /^[^\s/]+\.[^\s/.]{2,}/.test(value)) value = `https://${value}`;
  return isAllowedLink(value) ? value : null;
}

export function LinkDialog({ dialog, universitySlug, onSubmit, onRemove, onClose }) {
  return (
    <Dialog open onClose={onClose} labelledBy="link-dialog-title">
      <LinkForm dialog={dialog} universitySlug={universitySlug} onSubmit={onSubmit} onRemove={onRemove} onClose={onClose} />
    </Dialog>
  );
}

function LinkForm({ dialog, universitySlug, onSubmit, onRemove, onClose }) {
  const docMode = dialog.mode === 'doc';
  const [text, setText] = useState(dialog.text ?? '');
  const [href, setHref] = useState(dialog.href ?? '');
  const [docTitle, setDocTitle] = useState(dialog.title && dialog.title !== dialog.text ? dialog.title : '');
  const [errors, setErrors] = useState({});
  const [suggestions, setSuggestions] = useState({ query: '', titles: [] });
  const firstField = useRef(null);
  const isWiki = !href.trim();
  const title = normalizeTitle(docTitle || text);

  useEffect(() => {
    // 대화상자가 열리며 첫 칸에 초점을 주므로, 그 다음에 알맞은 칸으로 옮긴다.
    const frame = requestAnimationFrame(() => firstField.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  // 연결할 문서 후보(같은 대학 검색)
  useEffect(() => {
    if (!isWiki || [...title].length < 2) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const query = new URLSearchParams({ q: title, university: universitySlug, pageSize: '6' });
      api
        .get(`/api/search?${query}`, { signal: controller.signal })
        .then((result) => setSuggestions({ query: title, titles: [...new Set(result.items.map((item) => item.title))] }))
        .catch(() => {});
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isWiki, title, universitySlug]);

  function submit(event) {
    event.preventDefault();
    const label = text.replace(/\s+/g, ' ').trim();
    if (isWiki) {
      const error = validateTitle(title);
      if (error) {
        setErrors({ title: error === 'TITLE_REQUIRED' ? '보일 글자나 연결할 문서 제목을 입력해 주세요.' : TITLE_ERROR_MESSAGES[error] });
        return;
      }
      onSubmit({ text: label || title, href: '', title });
      return;
    }
    const url = normalizeHref(href);
    if (!url) {
      setErrors({ href: 'http(s) 주소, 메일 주소, 사이트 안 경로(/…)만 쓸 수 있어요.' });
      return;
    }
    if (!label) {
      setErrors({ text: '링크로 보일 글자를 입력해 주세요.' });
      return;
    }
    onSubmit({ text: label, href: url });
  }

  const known = suggestions.query === title && suggestions.titles.includes(title);
  const others = suggestions.query === title ? suggestions.titles.filter((item) => item !== title).slice(0, 5) : [];
  const heading = `${docMode ? '문서 링크' : '링크'} ${dialog.editing ? '고치기' : '넣기'}`;

  return (
    <form onSubmit={submit} className="link-form">
      <h2 id="link-dialog-title">{heading}</h2>
      <div className="field">
        <label htmlFor="link-text">보일 글자</label>
        <input
          id="link-text"
          ref={docMode || !dialog.text ? firstField : undefined}
          className="input"
          value={text}
          maxLength={200}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={Boolean(errors.text)}
        />
        <FieldError message={errors.text} />
      </div>
      <div className="field">
        <label htmlFor="link-url">주소 (선택)</label>
        <input
          id="link-url"
          ref={!docMode && dialog.text ? firstField : undefined}
          className="input"
          inputMode="url"
          placeholder="https://… — 비워 두면 같은 대학 문서로 연결해요"
          value={href}
          onChange={(e) => setHref(e.target.value)}
          aria-invalid={Boolean(errors.href)}
          aria-describedby="link-url-hint"
        />
        <p className="field__hint" id="link-url-hint">
          한글 주소도 그대로 쓸 수 있어요. 예: https://ko.wikipedia.org/wiki/대학교
        </p>
        <FieldError message={errors.href} />
      </div>

      {isWiki ? (
        <div className="field">
          <label htmlFor="link-doc-title">연결할 문서</label>
          <input
            id="link-doc-title"
            className="input"
            value={docTitle}
            maxLength={100}
            placeholder={text.trim() ? `${normalizeTitle(text)} (보일 글자와 같으면 비워 두세요)` : '문서 제목'}
            onChange={(e) => setDocTitle(e.target.value)}
            aria-invalid={Boolean(errors.title)}
            aria-describedby="link-doc-hint"
          />
          <p className="field__hint" id="link-doc-hint">
            {title ? (
              <>
                주소가 자동으로 만들어져요: <code>/u/{universitySlug}/w/{title}</code>
                {suggestions.query === title ? (known ? ' — 이미 있는 문서예요.' : ' — 아직 없는 문서예요. 누르면 새 문서를 만들 수 있어요.') : ''}
              </>
            ) : (
              '보일 글자와 같은 제목의 문서로 연결해요.'
            )}
          </p>
          <FieldError message={errors.title} />
          {others.length > 0 && (
            <div className="link-form__suggestions" role="group" aria-label="비슷한 문서">
              {others.map((item) => (
                <button key={item} type="button" className="btn btn--small btn--quiet" onClick={() => setDocTitle(item)}>
                  {item}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <div className="btn-row">
        <button className="btn btn--primary" type="submit">
          {dialog.editing ? '바꾸기' : '넣기'}
        </button>
        {dialog.editing ? (
          <button className="btn" type="button" onClick={onRemove}>
            링크 해제
          </button>
        ) : null}
        <button className="btn btn--quiet" type="button" onClick={onClose}>
          취소
        </button>
      </div>
    </form>
  );
}
