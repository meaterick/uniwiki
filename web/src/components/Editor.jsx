// 글쓰기 화면: 맨 위 제목, 그 아래 서식 도구, 본문(서식을 바로 보며 쓰는 편집기).
// 오른쪽 위에서 편집 · 미리보기 · 바뀐 내용 · Markdown(원문)으로 바꿔 볼 수 있다.
// 어느 방식으로 써도 저장 형식은 같은 Markdown이고, 미리보기는 문서 보기와 같은 규칙으로 그린다(W-02).
import { Suspense, lazy, useImperativeHandle, useRef, useState } from 'react';
import { Eye, FileCode, GitCompare, PenLine } from 'lucide-react';
import { storage, useDebounced } from '../hooks.js';
import { MarkdownView } from './MarkdownView.jsx';
import { DiffView } from './DiffView.jsx';
import { FieldError } from './ui.jsx';
import { VideoDialog } from './VideoDialog.jsx';
import { ACCEPTED_IMAGE_TYPES, imageFiles, uploadImage } from './upload.js';

const RichEditor = lazy(() => import('./rich/RichEditor.jsx'));
const MODE_KEY = 'uniwiki:editor-mode';
const MODES = [
  { id: 'rich', label: '편집', icon: PenLine },
  { id: 'preview', label: '미리보기', icon: Eye },
  { id: 'diff', label: '바뀐 내용', icon: GitCompare },
  { id: 'markdown', label: 'Markdown', icon: FileCode },
];

/**
 * @param ref  { flush(): string, focus(): void } — 저장 직전에 flush로 마지막 입력까지 반영된 Markdown을 받는다.
 * @param baseMarkdown  '바뀐 내용'에서 비교할 원래 내용
 * @param title  맨 위 제목(새 문서는 입력 칸, 편집은 문서 제목)
 * @param meta  제목 위 왼쪽 줄(문서 종류, 고치는 버전 등)
 */
export function Editor({ ref, value, onChange, universitySlug, error, disabled, baseMarkdown = '', title = null, meta = null }) {
  const [mode, setMode] = useState(() => (storage.get(MODE_KEY) === 'markdown' ? 'markdown' : 'rich'));
  const richRef = useRef(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  useImperativeHandle(
    ref,
    () => ({
      flush: () => (richRef.current ? richRef.current.flush() : valueRef.current),
      focus: () => {
        if (richRef.current) richRef.current.focus();
        else document.getElementById('editor-input')?.focus();
      },
    }),
    [],
  );

  function switchMode(next) {
    if (next === mode) return;
    if (mode === 'rich') richRef.current?.flush();
    setMode(next);
    if (next === 'rich' || next === 'markdown') storage.set(MODE_KEY, next);
  }

  return (
    <div className="write">
      <div className="write__top">
        <div className="write__meta">{meta}</div>
        <div className="write__views" role="tablist" aria-label="보기">
          {MODES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`editor-tab-${id}`}
              aria-selected={mode === id}
              aria-controls="editor-panel"
              onClick={() => switchMode(id)}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      {title}
      <div id="editor-panel" role="tabpanel" aria-labelledby={`editor-tab-${mode}`} className="write__panel">
        {mode === 'rich' && (
          <Suspense fallback={<div className="rich rich--loading">편집기를 불러오는 중…</div>}>
            <RichEditor handleRef={richRef} value={value} onChange={onChange} universitySlug={universitySlug} disabled={disabled} />
          </Suspense>
        )}
        {mode === 'markdown' && (
          <MarkdownSourceEditor value={value} onChange={onChange} universitySlug={universitySlug} error={error} disabled={disabled} />
        )}
        {mode === 'preview' && (
          <div className="write__view" aria-label="미리보기">
            {value.trim() ? <MarkdownView markdown={value} universitySlug={universitySlug} /> : <p className="field__hint">아직 쓴 내용이 없어요.</p>}
          </div>
        )}
        {mode === 'diff' && (
          <div className="write__view">
            <DiffView oldText={baseMarkdown} newText={value} oldLabel="편집 전" newLabel="지금 편집" />
          </div>
        )}
      </div>
      <FieldError id="editor-error" message={error} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Markdown 원문 편집(직접 문법을 쓰는 사람용). 넓은 화면에서는 옆에 미리보기를 함께 보여 준다.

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
      const text = `${head}${lead}${block}${trail}${tail}`;
      const pos = head.length + lead.length + block.length;
      return { text, selectStart: pos, selectEnd: pos };
    });
  return { wrap, prefixLines, insertBlock };
}

function MarkdownSourceEditor({ value, onChange, universitySlug, error, disabled }) {
  const textareaRef = useRef(null);
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState(null);
  const [videoOpen, setVideoOpen] = useState(false);
  const preview = useDebounced(value, 200);
  const actions = useTextareaActions(textareaRef, value, onChange);

  async function uploadFiles(files) {
    const images = imageFiles(files);
    if (!images.length) return;
    setUploadError(null);
    for (const file of images) {
      setUploading((n) => n + 1);
      try {
        const { url, alt } = await uploadImage(file);
        actions.insertBlock(`![${alt}](${url})`);
      } catch (err) {
        setUploadError(`${file.name}: ${err.message}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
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
    <div className="editor__source">
      <div className="editor__toolbar" role="toolbar" aria-label="Markdown 서식">
        <span className="editor__toolbar-note">원문(Markdown)을 직접 고쳐요.</span>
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
          accept={ACCEPTED_IMAGE_TYPES}
          multiple
          hidden
          onChange={(event) => {
            uploadFiles(event.target.files);
            event.target.value = '';
          }}
        />
      </div>
      <div className="editor__panes">
        <div>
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
        <div className="editor__preview" aria-label="미리보기">
          {preview.trim() ? <MarkdownView markdown={preview} universitySlug={universitySlug} /> : <p className="field__hint">미리보기가 여기에 나타납니다.</p>}
        </div>
      </div>
      {uploadError && <p className="notice notice--error">{uploadError}</p>}
      <VideoDialog
        key={videoOpen ? 'open' : 'closed'}
        open={videoOpen}
        onClose={() => setVideoOpen(false)}
        onInsert={(url) => {
          actions.insertBlock(url);
          setVideoOpen(false);
        }}
      />
    </div>
  );
}
