// 문서 편집기: 워드·구글 문서처럼 서식을 바로 보며 쓴다. 저장은 Markdown으로 한다.
// 손대지 않은 블록은 원문 Markdown을 그대로 두므로(docToMarkdown) 이력 비교에는 고친 부분만 보인다.
import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Bold,
  BookOpen,
  Code,
  ExternalLink,
  FileText,
  Image,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Pencil,
  SeparatorHorizontal,
  SquarePlay,
  SquareTerminal,
  Strikethrough,
  Table,
  TableColumnsSplit,
  TableRowsSplit,
  TextQuote,
  Trash2,
  Unlink,
} from 'lucide-react';
import { LIMITS, documentPath, parseVideoUrl } from '@uniwiki/shared';
import { docToMarkdown, markdownToDoc } from '@uniwiki/shared/editor-doc';
import { ACCEPTED_IMAGE_TYPES, imageFiles, uploadImage } from '../upload.js';
import { VideoDialog } from '../VideoDialog.jsx';
import { LinkDialog } from './LinkDialog.jsx';
import { columnAlign, createExtensions, isInTableCell, setColumnAlign } from './extensions.js';
import '../../styles/rich-editor.css';

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const EMIT_DELAY_MS = 250;

// Markdown으로 쓴 글을 붙여 넣으면 서식으로 바꿔 넣는다(서식이 든 HTML을 붙여 넣을 때는 그 서식을 쓴다).
const MARKDOWN_HINT =
  /(^|\n)[ \t]{0,3}(#{1,6}[ \t]|[-*+][ \t]|\d{1,9}[.)][ \t]|>[ \t]?|```|~~~|\|.*\|)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|!?\[[^\]\n]+\]\([^)\s]+\)|\[\[[^\]\n]+\]\]/;
const RICH_HTML = /<(p|h[1-6]|ul|ol|li|table|blockquote|img|pre|strong|em|b|i|a)\b/i;

function selectUi({ editor }) {
  if (!editor) return null;
  const { selection } = editor.state;
  const selected = selection instanceof NodeSelection ? selection.node : null;
  const inTable = isInTableCell(editor);
  return {
    editable: editor.isEditable,
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    strike: editor.isActive('strike'),
    code: editor.isActive('code'),
    h2: editor.isActive('heading', { level: 2 }),
    h3: editor.isActive('heading', { level: 3 }),
    blockquote: editor.isActive('blockquote'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    taskList: editor.isActive('taskList'),
    codeBlock: editor.isActive('codeBlock'),
    link: editor.isActive('link') ? (editor.getAttributes('link').href ?? '') : null,
    inTable,
    align: inTable ? columnAlign(editor.state) : null,
    selectedType: selected?.type.name ?? null,
    selectedAttrs: selected ? { ...selected.attrs } : null,
  };
}

// 영상 다음에 빈 문단을 두고 커서를 그리로 옮긴다(영상 카드가 선택된 채로 남지 않게).
function insertVideo(chain, url) {
  chain.insertContent([{ type: 'videoEmbed', attrs: { url } }, { type: 'paragraph' }]).run();
}

function ToolButton({ icon: Icon, glyph, label, shortcut, active, disabled, onClick, text }) {
  return (
    <button
      type="button"
      className={`rich-tool${text ? ' rich-tool--text' : ''}${glyph ? ' rich-tool--glyph' : ''}`}
      aria-label={label}
      title={shortcut ? `${label} · ${shortcut}` : label}
      aria-pressed={active === undefined ? undefined : Boolean(active)}
      disabled={disabled}
      // 버튼을 눌러도 편집기의 선택 영역과 커서 서식이 풀리지 않게 한다.
      // (굵게를 누르고 바로 입력하면 그 글자가 굵게 들어간다)
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {glyph ? <span aria-hidden="true">{glyph}</span> : <Icon size={19} strokeWidth={1.9} aria-hidden="true" />}
      {text ? <span>{text}</span> : null}
    </button>
  );
}

const Separator = () => <span className="rich-sep" aria-hidden="true" />;

export default function RichEditor({ value, onChange, universitySlug, disabled, handleRef }) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const editorRef = useRef(null);
  const sourceMapRef = useRef(null);
  const lastRef = useRef(value);
  const emittedRef = useRef([]);
  const cacheRef = useRef(new WeakMap());
  const timerRef = useRef(null);
  const fileRef = useRef(null);
  const openLinkRef = useRef(() => {});
  const pasteRef = useRef(() => false);
  const dropRef = useRef(() => false);
  const [linkDialog, setLinkDialog] = useState(null);
  const [videoDialog, setVideoDialog] = useState(null);
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState(null);
  const [stats, setStats] = useState({ chars: 0, length: (value ?? '').length });

  const initial = useMemo(() => markdownToDoc(value ?? ''), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sourceMapRef.current) sourceMapRef.current = initial.sourceMap;
  const extensions = useMemo(
    () =>
      createExtensions({
        placeholder: '내용을 입력하세요 — Markdown 문법도 바로 적용돼요.',
        onLink: () => openLinkRef.current(),
      }),
    [],
  );

  function serialize() {
    const editor = editorRef.current;
    return docToMarkdown(editor.state.doc, sourceMapRef.current, { cache: cacheRef.current });
  }

  function emitNow() {
    clearTimeout(timerRef.current);
    timerRef.current = null;
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return lastRef.current;
    const markdown = serialize();
    setStats({ chars: editor.state.doc.textContent.length, length: markdown.length });
    if (markdown !== lastRef.current) {
      lastRef.current = markdown;
      emittedRef.current = [...emittedRef.current.slice(-4), markdown];
      onChangeRef.current(markdown);
    }
    return markdown;
  }

  const editor = useEditor({
    extensions,
    content: initial.doc,
    editable: !disabled,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'md rich__content',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': '문서 내용',
        id: 'rich-editor-content',
        spellcheck: 'true',
      },
      handlePaste: (view, event) => pasteRef.current(view, event),
      handleDrop: (view, event, slice, moved) => dropRef.current(view, event, moved),
    },
    onCreate: ({ editor: created }) => {
      editorRef.current = created;
      setStats((prev) => ({ ...prev, chars: created.state.doc.textContent.length }));
    },
    onUpdate: () => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(emitNow, EMIT_DELAY_MS);
    },
  });
  editorRef.current = editor;
  const ui = useEditorState({ editor, selector: selectUi });

  // 부모가 내용을 바꿨을 때(임시 저장 불러오기, 최신본으로 다시 시작 등) 다시 읽는다.
  useEffect(() => {
    if (!editor) return;
    if (value === lastRef.current) {
      emittedRef.current = [];
      return;
    }
    if (emittedRef.current.includes(value)) return; // 이전에 보낸 값이 늦게 돌아온 경우
    clearTimeout(timerRef.current);
    const next = markdownToDoc(value ?? '');
    sourceMapRef.current = next.sourceMap;
    lastRef.current = value;
    emittedRef.current = [];
    editor.commands.setContent(next.doc, { emitUpdate: false });
    setStats({ chars: editor.state.doc.textContent.length, length: (value ?? '').length });
  }, [value, editor]);

  useEffect(() => {
    if (editor && editor.isEditable === Boolean(disabled)) editor.setEditable(!disabled);
  }, [editor, disabled]);

  useEffect(() => {
    if (handleRef) handleRef.current = { flush: emitNow, focus: () => editorRef.current?.commands.focus() };
  });
  // 화면을 떠날 때(다른 편집 방식으로 바꿀 때) 아직 보내지 않은 내용을 보낸다.
  useEffect(
    () => () => {
      if (timerRef.current) emitNow();
      if (handleRef) handleRef.current = null;
    },
    [], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // --- 이미지 ---

  async function insertImages(files, position = null) {
    const images = imageFiles(files);
    if (!images.length) return;
    setUploadError(null);
    let at = position;
    for (const file of images) {
      setUploading((n) => n + 1);
      try {
        const { url, alt } = await uploadImage(file);
        const current = editorRef.current;
        if (!current || current.isDestroyed) return;
        const content = { type: 'image', attrs: { src: url, alt } };
        if (at === null) {
          current.chain().focus().insertContent(content).run();
        } else {
          current.chain().focus().insertContentAt(at, content).run();
          at += 1;
        }
      } catch (error) {
        setUploadError(`${file.name}: ${error.message}`);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  pasteRef.current = (view, event) => {
    const files = imageFiles(event.clipboardData?.files);
    if (files.length) {
      event.preventDefault();
      insertImages(files);
      return true;
    }
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const html = event.clipboardData?.getData('text/html') ?? '';
    if (editorRef.current && isInTableCell(editorRef.current) && text) {
      // 표 칸은 한 줄만 쓸 수 있으므로 줄바꿈을 공백으로 바꿔 글자만 넣는다.
      event.preventDefault();
      view.dispatch(view.state.tr.insertText(text.replace(/\s*[\r\n]+\s*/g, ' ')).scrollIntoView());
      return true;
    }
    const trimmed = text.trim();
    const { $from, empty } = view.state.selection;
    if (!html && trimmed && !/\s/.test(trimmed) && parseVideoUrl(trimmed) && empty && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0) {
      // 빈 줄에 YouTube 주소만 붙여 넣으면 영상으로 넣는다.
      event.preventDefault();
      insertVideo(editorRef.current.chain().focus(), trimmed);
      return true;
    }
    if (text && !editorRef.current?.isActive('codeBlock') && !RICH_HTML.test(html) && MARKDOWN_HINT.test(text)) {
      event.preventDefault();
      const blocks = markdownToDoc(text).doc.content ?? [];
      const content = blocks.length === 1 && blocks[0].type === 'paragraph' ? (blocks[0].content ?? []) : blocks;
      if (content.length) editorRef.current.chain().focus().insertContent(content).run();
      return true;
    }
    return false;
  };

  dropRef.current = (view, event, moved) => {
    if (moved) return false;
    const files = imageFiles(event.dataTransfer?.files);
    if (!files.length) return false;
    event.preventDefault();
    const position = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
    insertImages(files, position);
    return true;
  };

  // --- 링크 ---

  openLinkRef.current = (mode = 'link') => {
    const current = editorRef.current;
    if (!current || !current.isEditable) return;
    const { state } = current;
    const { selection } = state;
    if (selection instanceof NodeSelection && selection.node.type.name === 'wikiLink') {
      const { title, label } = selection.node.attrs;
      setLinkDialog({ mode: 'doc', from: selection.from, to: selection.to, text: label || title, href: '', title, editing: true });
      return;
    }
    if (current.isActive('link')) {
      current.chain().extendMarkRange('link').run();
      const range = current.state.selection;
      setLinkDialog({
        mode,
        from: range.from,
        to: range.to,
        text: current.state.doc.textBetween(range.from, range.to, ' '),
        href: current.getAttributes('link').href ?? '',
        title: '',
        editing: true,
      });
      return;
    }
    const text = selection.empty ? '' : state.doc.textBetween(selection.from, selection.to, ' ');
    setLinkDialog({ mode, from: selection.from, to: selection.to, text, href: '', title: '', editing: false });
  };

  // 대화상자를 바로 닫고 편집기로 초점을 돌려준다(열려 있는 동안에는 바깥으로 초점을 옮길 수 없다).
  function closeDialogs() {
    flushSync(() => {
      setLinkDialog(null);
      setVideoDialog(null);
    });
    const current = editorRef.current;
    if (current && !current.isDestroyed) current.commands.focus();
  }

  function applyLink({ text, href, title }) {
    const current = editorRef.current;
    const dialog = linkDialog;
    closeDialogs();
    if (!current || !dialog) return;
    const range = { from: dialog.from, to: dialog.to };
    if (href) {
      const unchangedText = dialog.from !== dialog.to && text === dialog.text && !(dialog.mode === 'doc' && dialog.editing);
      if (unchangedText) {
        current.chain().setTextSelection(range).setLink({ href }).run();
      } else {
        current
          .chain()
          .insertContentAt(range, { type: 'text', text, marks: [{ type: 'link', attrs: { href } }] })
          .run();
      }
    } else {
      // 주소를 비우면 같은 대학의 문서 링크로 만든다.
      current
        .chain()
        .insertContentAt(range, { type: 'wikiLink', attrs: { title, label: text || title } })
        .run();
    }
  }

  function removeLink() {
    const current = editorRef.current;
    const dialog = linkDialog;
    closeDialogs();
    if (!current || !dialog) return;
    if (dialog.mode === 'doc' && dialog.editing) {
      current.chain().insertContentAt({ from: dialog.from, to: dialog.to }, { type: 'text', text: dialog.text }).run();
    } else {
      current.chain().setTextSelection({ from: dialog.from, to: dialog.to }).unsetLink().run();
    }
  }

  // --- 영상 ---

  function applyVideo(url) {
    const current = editorRef.current;
    const dialog = videoDialog;
    closeDialogs();
    if (!current) return;
    if (dialog?.editing) current.chain().updateAttributes('videoEmbed', { url }).run();
    else insertVideo(current.chain(), url);
  }

  if (!editor || !ui) return <div className="rich rich--loading">편집기를 준비하는 중…</div>;
  const run = (fn) => () => fn(editor.chain().focus()).run();
  const readOnly = !ui.editable;

  const overLimit = stats.length > LIMITS.MARKDOWN_MAX;

  return (
    <div className={`rich${readOnly ? ' rich--readonly' : ''}`}>
      <div className="rich__bars">
        <div className="rich__toolbar" role="toolbar" aria-label="서식 도구" aria-controls="rich-editor-content">
          <ToolButton icon={Bold} label="굵게" shortcut={`${MOD}+B`} active={ui.bold} disabled={readOnly} onClick={run((c) => c.toggleBold())} />
          <ToolButton icon={Italic} label="기울임" shortcut={`${MOD}+I`} active={ui.italic} disabled={readOnly} onClick={run((c) => c.toggleItalic())} />
          <ToolButton icon={Strikethrough} label="취소선" shortcut={`${MOD}+Shift+S`} active={ui.strike} disabled={readOnly} onClick={run((c) => c.toggleStrike())} />
          <Separator />
          <ToolButton glyph="H2" label="큰 제목" shortcut="## 입력" active={ui.h2} disabled={readOnly} onClick={run((c) => c.toggleHeading({ level: 2 }))} />
          <ToolButton glyph="H3" label="중간 제목" shortcut="### 입력" active={ui.h3} disabled={readOnly} onClick={run((c) => c.toggleHeading({ level: 3 }))} />
          <ToolButton icon={TextQuote} label="인용" shortcut="> 입력" active={ui.blockquote} disabled={readOnly} onClick={run((c) => c.toggleBlockquote())} />
          <Separator />
          <ToolButton icon={List} label="글머리 목록" shortcut="- 입력" active={ui.bulletList} disabled={readOnly} onClick={run((c) => c.toggleBulletList())} />
          <ToolButton icon={ListOrdered} label="번호 목록" shortcut="1. 입력" active={ui.orderedList} disabled={readOnly} onClick={run((c) => c.toggleOrderedList())} />
          <ToolButton icon={ListChecks} label="할 일 목록" shortcut="[ ] 입력" active={ui.taskList} disabled={readOnly} onClick={run((c) => c.toggleTaskList())} />
          <Separator />
          <ToolButton icon={Link} label="링크" shortcut={`${MOD}+K`} active={ui.link !== null} disabled={readOnly} onClick={() => openLinkRef.current('link')} />
          <ToolButton icon={BookOpen} label="문서 링크" shortcut="[[문서 제목]] 입력" disabled={readOnly} onClick={() => openLinkRef.current('doc')} />
          <ToolButton
            icon={Image}
            label={uploading ? `이미지 올리는 중(${uploading})` : '이미지'}
            shortcut="붙여넣기·끌어놓기도 돼요"
            disabled={readOnly}
            onClick={() => fileRef.current?.click()}
          />
          <ToolButton icon={SquarePlay} label="YouTube 영상" disabled={readOnly} onClick={() => setVideoDialog({ url: '', editing: false })} />
          <ToolButton icon={Code} label="코드" shortcut={`${MOD}+E`} active={ui.code} disabled={readOnly} onClick={run((c) => c.toggleCode())} />
          <ToolButton icon={SquareTerminal} label="코드 블록" shortcut="``` 입력" active={ui.codeBlock} disabled={readOnly} onClick={run((c) => c.toggleCodeBlock())} />
          <ToolButton
            icon={Table}
            label="표 넣기"
            disabled={readOnly || ui.inTable}
            onClick={run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))}
          />
          <ToolButton icon={SeparatorHorizontal} label="구분선" shortcut="--- 입력" disabled={readOnly} onClick={run((c) => c.setHorizontalRule())} />
          {uploading ? (
            <span className="rich__uploading" role="status">
              이미지 올리는 중({uploading})…
            </span>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES}
            multiple
            hidden
            onChange={(event) => {
              insertImages(event.target.files);
              event.target.value = '';
            }}
          />
        </div>
        <ContextBar
          editor={editor}
          ui={ui}
          universitySlug={universitySlug}
          readOnly={readOnly}
          onEditLink={() => openLinkRef.current('link')}
          onEditVideo={(url) => setVideoDialog({ url, editing: true })}
        />
      </div>

      <EditorContent editor={editor} />

      <div className="rich__status" aria-live="polite">
        <span>
          {stats.chars.toLocaleString('ko-KR')}자
          {overLimit ? (
            <strong className="rich__status-warn">
              {' '}
              · 저장 형식 기준 {stats.length.toLocaleString('ko-KR')}/{LIMITS.MARKDOWN_MAX.toLocaleString('ko-KR')}자 — 너무 길어요
            </strong>
          ) : null}
        </span>
        <span className="rich__hint">
          {ui.inTable
            ? '표: Tab은 다음 칸, Enter는 아래 칸으로 이동해요. 칸 안에서는 줄을 바꿀 수 없어요.'
            : `**굵게** · ## 제목 · - 목록 · [ ] 할 일 · [[문서]]처럼 써도 바로 서식이 돼요 · ${MOD}+S 저장`}
        </span>
      </div>
      {uploadError && (
        <p className="notice notice--error" role="alert">
          {uploadError}
        </p>
      )}

      {linkDialog && (
        <LinkDialog dialog={linkDialog} universitySlug={universitySlug} onSubmit={applyLink} onRemove={removeLink} onClose={closeDialogs}
        />
      )}
      <VideoDialog
        key={videoDialog ? `${videoDialog.editing}:${videoDialog.url}` : 'closed'}
        open={Boolean(videoDialog)}
        initialUrl={videoDialog?.url ?? ''}
        onClose={closeDialogs}
        onInsert={applyVideo}
      />
    </div>
  );
}

function ContextBar({ editor, ui, universitySlug, readOnly, onEditLink, onEditVideo }) {
  if (readOnly) return null;
  const chain = () => editor.chain().focus();

  if (ui.selectedType === 'image') {
    return (
      <div className="rich__context" role="group" aria-label="이미지 설정">
        <ImageAltField editor={editor} alt={ui.selectedAttrs.alt ?? ''} />
        <ToolButton icon={Trash2} label="이미지 삭제" text="삭제" onClick={() => chain().deleteSelection().run()} />
      </div>
    );
  }

  if (ui.selectedType === 'wikiLink') {
    const { title, label } = ui.selectedAttrs;
    return (
      <div className="rich__context" role="group" aria-label="문서 링크 설정">
        <span className="rich__context-label">
          <FileText size={16} aria-hidden="true" /> 문서: <strong>{title}</strong>
          {label && label !== title ? ` · 보일 글자 "${label}"` : ''}
        </span>
        <ToolButton icon={Pencil} label="문서 링크 고치기" text="고치기" onClick={onEditLink} />
        <a className="rich-tool rich-tool--text" href={documentPath(universitySlug, title)} target="_blank" rel="noopener" title="새 탭에서 문서 열기">
          <ExternalLink size={18} aria-hidden="true" />
          <span>열기</span>
        </a>
        <ToolButton
          icon={Unlink}
          label="링크를 글자로 바꾸기"
          text="글자로"
          onClick={() => chain().insertContent({ type: 'text', text: label || title }).run()}
        />
      </div>
    );
  }

  if (ui.selectedType === 'videoEmbed') {
    return (
      <div className="rich__context" role="group" aria-label="영상 설정">
        <span className="rich__context-label">
          <SquarePlay size={16} aria-hidden="true" /> <span className="rich__context-url">{ui.selectedAttrs.url}</span>
        </span>
        <ToolButton icon={Pencil} label="영상 주소 바꾸기" text="주소 바꾸기" onClick={() => onEditVideo(ui.selectedAttrs.url)} />
        <ToolButton icon={Trash2} label="영상 삭제" text="삭제" onClick={() => chain().deleteSelection().run()} />
      </div>
    );
  }

  if (ui.inTable) {
    return (
      <div className="rich__context" role="group" aria-label="표 편집">
        <ToolButton icon={BetweenHorizontalStart} label="위에 행 추가" onClick={() => chain().addRowBefore().run()} />
        <ToolButton icon={BetweenHorizontalEnd} label="아래에 행 추가" onClick={() => chain().addRowAfter().run()} />
        <ToolButton icon={BetweenVerticalStart} label="왼쪽에 열 추가" onClick={() => chain().addColumnBefore().run()} />
        <ToolButton icon={BetweenVerticalEnd} label="오른쪽에 열 추가" onClick={() => chain().addColumnAfter().run()} />
        <ToolButton icon={TableRowsSplit} label="행 삭제" onClick={() => chain().deleteRow().run()} />
        <ToolButton icon={TableColumnsSplit} label="열 삭제" onClick={() => chain().deleteColumn().run()} />
        <Separator />
        <ToolButton icon={AlignLeft} label="열 왼쪽 정렬" active={ui.align === 'left'} onClick={() => setColumnAlign(editor, ui.align === 'left' ? null : 'left')} />
        <ToolButton icon={AlignCenter} label="열 가운데 정렬" active={ui.align === 'center'} onClick={() => setColumnAlign(editor, ui.align === 'center' ? null : 'center')} />
        <ToolButton icon={AlignRight} label="열 오른쪽 정렬" active={ui.align === 'right'} onClick={() => setColumnAlign(editor, ui.align === 'right' ? null : 'right')} />
        <Separator />
        <ToolButton icon={Trash2} label="표 삭제" text="표 삭제" onClick={() => chain().deleteTable().run()} />
      </div>
    );
  }

  if (ui.link !== null) {
    return (
      <div className="rich__context" role="group" aria-label="링크 설정">
        <span className="rich__context-label">
          <Link size={16} aria-hidden="true" /> <span className="rich__context-url">{ui.link}</span>
        </span>
        <ToolButton icon={Pencil} label="링크 고치기" text="고치기" onClick={onEditLink} />
        <a className="rich-tool rich-tool--text" href={ui.link} target="_blank" rel="noopener noreferrer" title="새 탭에서 링크 열기">
          <ExternalLink size={18} aria-hidden="true" />
          <span>열기</span>
        </a>
        <ToolButton icon={Unlink} label="링크 해제" text="해제" onClick={() => chain().extendMarkRange('link').unsetLink().run()} />
      </div>
    );
  }

  return null;
}

function ImageAltField({ editor, alt }) {
  const [draft, setDraft] = useState(alt);
  useEffect(() => setDraft(alt), [alt]);
  const commit = (next) => editor.chain().updateAttributes('image', { alt: next.trim() }).run();
  return (
    <label className="rich__context-field">
      <span>대체 텍스트</span>
      <input
        className="input"
        value={draft}
        maxLength={200}
        placeholder="사진을 볼 수 없는 사람을 위한 설명"
        onChange={(event) => {
          setDraft(event.target.value);
          commit(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            editor.commands.focus();
          }
        }}
      />
    </label>
  );
}
