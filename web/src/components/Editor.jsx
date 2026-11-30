// Markdown 편집기: 도구 모음, 이미지 올리기(붙여넣기·끌어놓기), 같은 규칙의 미리보기
import { useRef, useState } from 'react';
import { parseVideoUrl } from '@uniwiki/shared';
import { api } from '../api.js';
import { useDebounced } from '../hooks.js';
import { MarkdownView } from './MarkdownView.jsx';
import { Dialog, FieldError } from './ui.jsx';

function useTextareaActions(ref, value, onChange) {
  const apply = (transform) => {
    const el = ref.current;
    // 업로드처럼 비동기 작업 뒤에도 최신 입력을 기준으로 끼워 넣는다.
    const current = el ? el.value : value;
    const start = el?.selectionStart ?? current.length;
    const end = el?.selectionEnd ?? current.length;
    const { text, selectStart, selectEnd } = transform(current.slice(0, start), current.slice(start, end), current.slice(end));
    onChange(text);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      el.setSelectionRange(selectStart, selectEnd);
    });
  };
  const wrap = (before, after = before, placeholder = '') =>
    apply((head, selected, tail) => {
      const inner = selected || placeholder;
      return {
        text: `${head}${before}${inner}${after}${tail}`,
        selectStart: head.length + before.length,
        selectEnd: head.length + before.length + inner.length,
      };
    });
  const prefixLines = (prefix) =>
    apply((head, selected, tail) => {
      const lineStart = head.lastIndexOf('\n') + 1;
      const before = head.slice(0, lineStart);
      const block = head.slice(lineStart) + selected;
      const lines = (block || '').split('\n').map((line) => `${prefix}${line}`);
      const text = `${before}${lines.join('\n')}${tail}`;
      return { text, selectStart: before.length + prefix.length, selectEnd: before.length + lines.join('\n').length };
    });
  const insertBlock = (block) =>
    apply((head, selected, tail) => {
      const lead = head && !head.endsWith('\n\n') ? (head.endsWith('\n') ? '\n' : '\n\n') : '';
      const trail = tail.startsWith('\n') ? '\n' : '\n\n';
      const text = `${head}${lead}${block}${trail}${selected ? '' : ''}${tail}`;
      const pos = head.length + lead.length + block.length;
      return { text, selectStart: pos, selectEnd: pos };
    });
  const insertInline = (snippet) =>
    apply((head, selected, tail) => ({
      text: `${head}${snippet}${tail}`,
      selectStart: head.length + snippet.length,
      selectEnd: head.length + snippet.length,
    }));
  return { wrap, prefixLines, insertBlock, insertInline };
}

export function Editor({ value, onChange, universitySlug, error, disabled }) {
  const textareaRef = useRef(null);
  const fileRef = useRef(null);
  const [pane, setPane] = useState('write');
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const [videoUrl, setVideoUrl] = useState('');
  const [videoError, setVideoError] = useState(null);
  const preview = useDebounced(value, 200);
  const actions = useTextareaActions(textareaRef, value, onChange);

  async function uploadFiles(files) {
    const images = [...files].filter((file) => file.type.startsWith('image/'));
    if (!images.length) return;
    setUploadError(null);
    for (const file of images) {
      setUploading((n) => n + 1);
      try {
        const form = new FormData();
        form.append('file', file);
        const media = await api.upload('/api/media', form);
        const alt = file.name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '') || '이미지';
        actions.insertBlock(`![${alt}](${media.url})`);
      } catch (err) {
        setUploadError(`${file.name}: ${err.message}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  function insertVideo(event) {
    event.preventDefault();
    const video = parseVideoUrl(videoUrl);
    if (!video) {
      setVideoError('YouTube 영상 주소만 넣을 수 있어요. 예: https://youtu.be/영상ID');
      return;
    }
    actions.insertBlock(videoUrl.trim());
    setVideoUrl('');
    setVideoError(null);
    setVideoOpen(false);
  }

  const tools = [
    { label: '굵게', run: () => actions.wrap('**', '**', '굵은 글씨') },
    { label: '기울임', run: () => actions.wrap('*', '*', '기울인 글씨') },
    { label: '제목', run: () => actions.prefixLines('## ') },
    { label: '목록', run: () => actions.prefixLines('- ') },
    { label: '인용', run: () => actions.prefixLines('> ') },
    { label: '링크', run: () => actions.wrap('[', '](https://)', '링크 글자') },
    { label: '문서 연결', run: () => actions.wrap('[[', ']]', '문서 제목') },
    { label: '표', run: () => actions.insertBlock('| 항목 | 내용 |\n| --- | --- |\n|  |  |') },
  ];

  return (
    <div className="editor">
      <div className="tabs editor__mobile-tabs" role="tablist" aria-label="편집 화면">
        <button type="button" role="tab" aria-selected={pane === 'write'} onClick={() => setPane('write')}>
          쓰기
        </button>
        <button type="button" role="tab" aria-selected={pane === 'preview'} onClick={() => setPane('preview')}>
          미리보기
        </button>
      </div>
      <div className="editor__toolbar" role="toolbar" aria-label="서식">
        {tools.map((tool) => (
          <button key={tool.label} type="button" className="btn btn--quiet" onClick={tool.run} disabled={disabled}>
            {tool.label}
          </button>
        ))}
        <button type="button" className="btn btn--quiet" onClick={() => fileRef.current?.click()} disabled={disabled}>
          {uploading ? `이미지 처리 중(${uploading})…` : '이미지'}
        </button>
        <button type="button" className="btn btn--quiet" onClick={() => setVideoOpen(true)} disabled={disabled}>
          YouTube
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          multiple
          hidden
          onChange={(event) => {
            uploadFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </div>
      <div className="editor__panes">
        <div data-hidden-mobile={pane !== 'write'}>
          <label className="visually-hidden" htmlFor="editor-input">
            본문 (Markdown)
          </label>
          <textarea
            id="editor-input"
            ref={textareaRef}
            className="textarea editor__input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onPaste={(event) => {
              if (event.clipboardData?.files?.length) {
                event.preventDefault();
                uploadFiles(event.clipboardData.files);
              }
            }}
            onDrop={(event) => {
              if (event.dataTransfer?.files?.length) {
                event.preventDefault();
                uploadFiles(event.dataTransfer.files);
              }
            }}
            spellCheck={false}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'editor-error' : undefined}
            disabled={disabled}
          />
        </div>
        <div className="sheet editor__preview" data-hidden-mobile={pane !== 'preview'} aria-label="미리보기">
          {preview.trim() ? <MarkdownView markdown={preview} universitySlug={universitySlug} /> : <p className="field__hint">미리보기가 여기에 나타납니다.</p>}
        </div>
      </div>
      <FieldError id="editor-error" message={error} />
      {uploadError && <p className="notice notice--error">{uploadError}</p>}

      <Dialog open={videoOpen} onClose={() => setVideoOpen(false)} labelledBy="video-title">
        <form onSubmit={insertVideo}>
          <h2 id="video-title">YouTube 영상 넣기</h2>
          <div className="field">
            <label htmlFor="video-url">영상 주소</label>
            <input
              id="video-url"
              className="input"
              type="url"
              placeholder="https://youtu.be/…"
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              aria-invalid={Boolean(videoError)}
              autoFocus
            />
            <p className="field__hint">주소는 그대로 저장되고, 문서에서는 영상 플레이어로 보입니다.</p>
            <FieldError message={videoError} />
          </div>
          <div className="btn-row">
            <button className="btn btn--primary" type="submit">
              넣기
            </button>
            <button className="btn btn--quiet" type="button" onClick={() => setVideoOpen(false)}>
              취소
            </button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
