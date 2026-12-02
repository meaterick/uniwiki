// 새 문서 만들기 · 문서 편집
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  DOC_TYPE_LABELS,
  documentPath,
  extractMediaIds,
  GENERAL_GUIDELINES,
  LIMITS,
  normalizeTitle,
  PROFESSOR_GUIDELINES,
  PROFESSOR_TEMPLATE,
  TITLE_ERROR_MESSAGES,
  universityPath,
  validateTitle,
} from '@uniwiki/shared';
import { api } from '../api.js';
import { useAuth, useToast } from '../app-state.jsx';
import { storage, useApi, useDocumentTitle } from '../hooks.js';
import { timeAgo } from '../format.js';
import { Editor } from '../components/Editor.jsx';
import { DiffView } from '../components/DiffView.jsx';
import { ErrorState, FieldError, Loading, UniversityStrip, themeStyle } from '../components/ui.jsx';

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Ctrl+S(⌘+S)로 저장. 편집기·제목·요약 어디에 있어도 동작한다. */
function useSaveShortcut(save) {
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    function onKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveRef.current?.();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

function useDraft(key, snapshot, enabled) {
  const [offer, setOffer] = useState(null);
  const checked = useRef(false);
  useEffect(() => {
    if (!key || checked.current) return;
    checked.current = true;
    const draft = storage.get(key);
    if (draft && Date.now() - draft.savedAt < DRAFT_TTL_MS) setOffer(draft);
    else if (draft) storage.remove(key);
  }, [key]);
  useEffect(() => {
    if (!key || !enabled) return undefined;
    const timer = setTimeout(() => storage.set(key, { ...snapshot, savedAt: Date.now() }), 800);
    return () => clearTimeout(timer);
  }, [key, enabled, JSON.stringify(snapshot)]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    offer,
    dismiss: () => setOffer(null),
    clear: () => {
      storage.remove(key);
      setOffer(null);
    },
  };
}

function Guidelines({ type }) {
  const items = type === 'PROFESSOR' ? PROFESSOR_GUIDELINES : GENERAL_GUIDELINES;
  return (
    <details className="aside-box" open={type === 'PROFESSOR'}>
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
        {type === 'PROFESSOR' ? '교수 문서 작성 안내' : '작성 안내'}
      </summary>
      <ul className="guidelines" style={{ marginTop: 10 }}>
        {items.map((text) => (
          <li key={text}>{text}</li>
        ))}
        <li>
          <Link to="/help/markdown" target="_blank" rel="noopener">
            문서 작성법(Markdown) 보기
          </Link>
        </li>
      </ul>
    </details>
  );
}

function FilteredNotice({ result }) {
  const lines = [...new Set(result.filterMatches?.filter((m) => !m.field).map((m) => m.line) ?? [])];
  const inSummary = result.filterMatches?.some((m) => m.field === 'summary');
  const where = [lines.length ? `${lines.join(', ')}번째 줄` : null, inSummary ? '편집 요약' : null].filter(Boolean).join(', ');
  return (
    <div className="notice" role="alert">
      <p>
        <strong>r{result.revisionNumber}을 저장했지만 지금은 회원님만 볼 수 있어요.</strong> 욕설 필터에 걸린 표현이 있습니다
        {where ? `(${where})` : ''}. 그 부분을 고쳐 다시 저장하면 공개됩니다.
      </p>
      {result.publicRevisionId ? <p>다른 사람에게는 기존 공개본이 그대로 보입니다.</p> : null}
    </div>
  );
}

function SaveBar({ summary, onSummary, onSave, onCancel, busy, disabled, fieldError, saveLabel = '저장' }) {
  return (
    <div className="sheet" style={{ padding: 16 }}>
      <div className="field" style={{ marginBottom: 12 }}>
        <label htmlFor="summary">편집 요약 (선택)</label>
        <input
          id="summary"
          className="input"
          maxLength={LIMITS.SUMMARY_MAX}
          placeholder="무엇을 바꿨는지 짧게 적어 주세요. 예: 시험기간 운영 시간 추가"
          value={summary}
          onChange={(e) => onSummary(e.target.value)}
          aria-invalid={Boolean(fieldError)}
        />
        <FieldError message={fieldError} />
      </div>
      <div className="btn-row">
        <button
          className="btn btn--primary"
          type="button"
          onClick={onSave}
          disabled={busy || disabled}
          title={`${saveLabel} (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'}+S)`}
        >
          {busy ? '저장하는 중…' : saveLabel}
        </button>
        <button className="btn btn--quiet" type="button" onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  );
}

/** 글쓰기 화면 맨 위의 큰 제목 칸. Enter를 누르면 본문으로 넘어간다. */
function TitleField({ value, onChange, error, slug, onEnter }) {
  const ref = useRef(null);
  useEffect(() => {
    // 긴 제목은 줄을 바꿔 다 보이게 한다.
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <div className="write__head">
      <label htmlFor="title" className="visually-hidden">
        문서 제목
      </label>
      <textarea
        id="title"
        ref={ref}
        className="write__title"
        rows={1}
        value={value}
        maxLength={LIMITS.TITLE_MAX}
        placeholder="제목"
        onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, ' '))}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
            event.preventDefault();
            onEnter?.();
          }
        }}
        aria-invalid={Boolean(error)}
        aria-describedby="title-hint"
      />
      <p className="write__url" id="title-hint">
        <span className="doc-url-preview">
          {window.location.host}/u/{slug}/w/{normalizeTitle(value) || '제목'}
        </span>{' '}
        · 주소는 제목으로 자동으로 정해지고, 제목은 만든 뒤 바꿀 수 없어요.
      </p>
      <FieldError message={error} />
    </div>
  );
}

function LoginOrVerify({ university }) {
  const { user } = useAuth();
  const location = useLocation();
  return (
    <div className="container narrow">
      <div className="notice" style={{ marginTop: 32 }}>
        {user ? (
          <p>
            이 문서는 {university.name} 학생 인증을 마친 회원만 편집할 수 있어요. <Link to={`/account/verify?u=${university.id}`}>학생 인증하기</Link>
          </p>
        ) : (
          <p>
            편집하려면 <Link to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search)}`}>로그인</Link>이 필요해요.
          </p>
        )}
      </div>
    </div>
  );
}

function describeSaveError(error) {
  if (error.status === 401) return '로그인이 끊겼습니다. 다시 로그인한 뒤 저장해 주세요. 작성한 내용은 이 브라우저에 임시 저장되어 있습니다.';
  if (error.code === 'WRITE_FORBIDDEN') return '이 대학 학생 인증을 마친 회원만 저장할 수 있습니다.';
  return error.message;
}

// ---------------------------------------------------------------------------

export function NewDocumentPage() {
  const { univ } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { loading: authLoading } = useAuth();
  const university = useApi(`/api/universities/${encodeURIComponent(univ)}`);
  const initialType = params.get('type') === 'PROFESSOR' ? 'PROFESSOR' : 'GENERAL';
  const [title, setTitle] = useState(params.get('title') ?? '');
  const [type, setType] = useState(initialType);
  const [markdown, setMarkdown] = useState(initialType === 'PROFESSOR' ? PROFESSOR_TEMPLATE : '');
  const [summary, setSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [existing, setExisting] = useState(null);
  const touched = markdown.trim() !== '' && markdown !== PROFESSOR_TEMPLATE;
  const draft = useDraft(`uniwiki:draft:new:${univ}`, { title, type, markdown, summary }, touched);
  const editorRef = useRef(null);
  const busyRef = useRef(false);
  useDocumentTitle('새 문서');
  useSaveShortcut(() => save());

  if (university.error) return <ErrorState error={university.error} />;
  if (!university.data || authLoading) return <Loading />;
  const u = university.data;
  if (!u.viewer.isMember) return <LoginOrVerify university={u} />;

  function changeType(next) {
    setType(next);
    if (next === 'PROFESSOR' && !markdown.trim()) setMarkdown(PROFESSOR_TEMPLATE);
    if (next === 'GENERAL' && markdown === PROFESSOR_TEMPLATE) setMarkdown('');
  }

  async function save() {
    if (busyRef.current || !university.data?.viewer.isMember) return;
    const content = editorRef.current?.flush() ?? markdown;
    const normalized = normalizeTitle(title);
    const titleError = validateTitle(normalized);
    if (titleError) {
      setErrors({ title: TITLE_ERROR_MESSAGES[titleError] });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setErrors({});
    setMessage(null);
    setExisting(null);
    try {
      const result = await api.post(`/api/universities/${encodeURIComponent(u.slug)}/documents`, {
        title: normalized,
        type,
        markdown: content,
        summary: summary || null,
        attachmentIds: extractMediaIds(content),
      });
      draft.clear();
      const path = documentPath(u.slug, result.title);
      if (result.visibility === 'PUBLIC') {
        toast('문서를 만들었습니다.');
        navigate(path);
      } else {
        navigate(`${path}/edit?from=${result.revisionId}`, { state: { filtered: result } });
      }
    } catch (error) {
      if (error.code === 'DOCUMENT_EXISTS') setExisting(error.details);
      else if (error.code === 'VALIDATION_ERROR') setErrors(error.fields);
      else setMessage(describeSaveError(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div style={themeStyle(u)}>
      <UniversityStrip university={u} />
      <div className="container stack" style={{ marginTop: 24 }}>
        <h1 className="visually-hidden">새 문서 만들기</h1>
        {draft.offer && (
          <div className="notice">
            <p>{timeAgo(draft.offer.savedAt)}에 쓰다 만 문서가 이 브라우저에 있습니다.</p>
            <div className="btn-row">
              <button
                className="btn btn--small"
                type="button"
                onClick={() => {
                  setTitle(draft.offer.title ?? '');
                  setType(draft.offer.type ?? 'GENERAL');
                  setMarkdown(draft.offer.markdown ?? '');
                  setSummary(draft.offer.summary ?? '');
                  draft.dismiss();
                }}
              >
                이어서 쓰기
              </button>
              <button className="btn btn--small btn--quiet" type="button" onClick={draft.clear}>
                지우기
              </button>
            </div>
          </div>
        )}
        <Guidelines type={type} />
        {existing && (
          <div className="notice notice--error" role="alert">
            <p>
              <strong>같은 제목의 문서가 이미 있습니다.</strong> 작성한 내용은 이 화면에 그대로 있으니, 기존 문서를 편집해 내용을 더해 주세요.
            </p>
            <Link className="btn btn--small" to={`${documentPath(u.slug, existing.title)}/edit`}>
              기존 문서 편집하기
            </Link>
          </div>
        )}
        {message && (
          <p className="notice notice--error" role="alert">
            {message}
          </p>
        )}
        <Editor
          ref={editorRef}
          value={markdown}
          onChange={setMarkdown}
          baseMarkdown={type === 'PROFESSOR' ? PROFESSOR_TEMPLATE : ''}
          universitySlug={u.slug}
          error={errors.markdown || errors.attachmentIds}
          meta={
            <>
              <span className="write__meta-label">새 문서</span>
              <div className="write__type" role="radiogroup" aria-label="문서 종류">
                {['GENERAL', 'PROFESSOR'].map((value) => (
                  <button key={value} type="button" role="radio" aria-checked={type === value} onClick={() => changeType(value)}>
                    {DOC_TYPE_LABELS[value]}
                  </button>
                ))}
              </div>
              <FieldError message={errors.type} />
            </>
          }
          title={<TitleField value={title} onChange={setTitle} error={errors.title} slug={u.slug} onEnter={() => editorRef.current?.focus()} />}
        />
        <SaveBar
          summary={summary}
          onSummary={setSummary}
          onSave={save}
          onCancel={() => navigate(universityPath(u.slug))}
          busy={busy}
          fieldError={errors.summary}
          saveLabel="문서 만들기"
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function EditPage() {
  const { univ, title } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const from = params.get('from') ? Number(params.get('from')) : null;
  const docRequest = useApi(`/api/universities/${encodeURIComponent(univ)}/documents/by-title/${encodeURIComponent(title)}`);
  const doc = docRequest.data;
  const baseId = from ?? doc?.revision?.id ?? doc?.ownPendingRevision?.id ?? null;
  const baseRequest = useApi(doc && baseId ? `/api/documents/${doc.id}/revisions/${baseId}` : null);

  const [form, setForm] = useState(null);
  const [initialMarkdown, setInitialMarkdown] = useState('');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [filtered, setFiltered] = useState(location.state?.filtered ?? null);
  const [conflict, setConflict] = useState(null);
  const draftKey = doc ? `uniwiki:draft:doc:${doc.id}` : null;
  const dirty = Boolean(form && form.markdown !== initialMarkdown);
  const draft = useDraft(draftKey, form ?? {}, dirty);
  const editorRef = useRef(null);
  const busyRef = useRef(false);
  useDocumentTitle(doc ? `${doc.title} 편집` : '편집');
  useSaveShortcut(() => save());

  useEffect(() => {
    if (form || !doc) return;
    if (baseId && !baseRequest.data) return;
    const markdown = baseRequest.data?.revision.markdown ?? '';
    setInitialMarkdown(markdown);
    setForm({ markdown, summary: '', baseRevisionId: baseId, expectedPublicRevisionId: doc.publicRevisionId ?? null });
  }, [doc, baseId, baseRequest.data, form]);

  if (docRequest.error) return <ErrorState error={docRequest.error} />;
  if (baseRequest.error) return <ErrorState error={baseRequest.error} />;
  if (!doc || !form) return <Loading />;
  if (!doc.viewer.canEdit) return <LoginOrVerify university={doc.university} />;

  const path = documentPath(doc.university.slug, doc.title);
  const update = (changes) => setForm((prev) => ({ ...prev, ...changes }));

  async function save() {
    if (busyRef.current || !form || !doc?.viewer.canEdit || conflict) return;
    const content = editorRef.current?.flush() ?? form.markdown;
    if (content === initialMarkdown) {
      setMessage('바뀐 내용이 없어서 저장하지 않았어요.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const result = await api.patch(`/api/documents/${doc.id}`, {
        baseRevisionId: form.baseRevisionId,
        expectedPublicRevisionId: form.expectedPublicRevisionId,
        markdown: content,
        summary: form.summary || null,
        attachmentIds: extractMediaIds(content),
      });
      draft.clear();
      if (result.visibility === 'PUBLIC') {
        toast(`r${result.revisionNumber}을 저장했습니다.`);
        navigate(path);
        return;
      }
      setFiltered(result);
      setInitialMarkdown(content);
      update({ markdown: content, baseRevisionId: result.revisionId });
      window.scrollTo(0, 0);
    } catch (error) {
      if (error.code === 'REVISION_CONFLICT') {
        const currentId = error.details?.currentPublicRevisionId;
        let current = null;
        if (currentId) {
          try {
            current = (await api.get(`/api/documents/${doc.id}/revisions/${currentId}`)).revision;
          } catch {
            current = null;
          }
        }
        setConflict({ currentId: currentId ?? null, current });
        window.scrollTo(0, 0);
      } else if (error.code === 'VALIDATION_ERROR') {
        setErrors(error.fields);
        if (!Object.keys(error.fields).length) setMessage(error.message);
      } else {
        setMessage(describeSaveError(error));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div style={themeStyle(doc.university)}>
      <UniversityStrip university={doc.university} />
      <div className="container stack" style={{ marginTop: 24 }}>
        {filtered && <FilteredNotice result={filtered} />}

        {conflict && (
          <div className="notice notice--error stack" role="alert">
            <p>
              <strong>편집하는 동안 다른 사람이 문서를 먼저 고쳤습니다.</strong> 회원님이 쓴 내용은 편집기에 그대로 있어요. 아래에서
              최신 공개본과 비교한 뒤, 필요한 내용을 합쳐서 다시 저장해 주세요.
            </p>
            {conflict.current && (
              <DiffView oldText={conflict.current.markdown} newText={form.markdown} oldLabel={`최신 공개본 r${conflict.current.number}`} newLabel="내 편집" />
            )}
            <div className="btn-row">
              <button
                className="btn btn--primary btn--small"
                type="button"
                onClick={() => {
                  update({ baseRevisionId: conflict.currentId ?? form.baseRevisionId, expectedPublicRevisionId: conflict.currentId });
                  setConflict(null);
                }}
              >
                최신 공개본 기준으로 이어서 편집
              </button>
              {conflict.current && (
                <button
                  className="btn btn--small"
                  type="button"
                  onClick={() => {
                    if (!window.confirm('내가 쓴 내용을 버리고 최신 공개본으로 다시 시작할까요?')) return;
                    update({ markdown: conflict.current.markdown, baseRevisionId: conflict.currentId, expectedPublicRevisionId: conflict.currentId });
                    setInitialMarkdown(conflict.current.markdown);
                    setConflict(null);
                  }}
                >
                  최신 공개본으로 다시 시작
                </button>
              )}
            </div>
          </div>
        )}

        {draft.offer && draft.offer.markdown !== form.markdown && (
          <div className="notice">
            <p>{timeAgo(draft.offer.savedAt)}에 이 문서를 편집하다 저장하지 않은 내용이 이 브라우저에 있습니다.</p>
            <div className="btn-row">
              <button
                className="btn btn--small"
                type="button"
                onClick={() => {
                  update({ markdown: draft.offer.markdown, summary: draft.offer.summary ?? '' });
                  draft.dismiss();
                }}
              >
                그 내용 불러오기
              </button>
              <button className="btn btn--small btn--quiet" type="button" onClick={draft.clear}>
                지우기
              </button>
            </div>
          </div>
        )}

        <Guidelines type={doc.type} />
        {message && (
          <p className="notice notice--error" role="alert">
            {message}
          </p>
        )}
        <Editor
          ref={editorRef}
          value={form.markdown}
          onChange={(markdown) => update({ markdown })}
          baseMarkdown={initialMarkdown}
          universitySlug={doc.university.slug}
          error={errors.markdown || errors.attachmentIds || errors.baseRevisionId}
          meta={
            <span>
              {from && from !== doc.revision?.id
                ? `회원님만 볼 수 있는 r${baseRequest.data?.revision.number}을 고치고 있어요.`
                : doc.revision
                  ? `현재 공개본 r${doc.revision.number}을 고치고 있어요.`
                  : '아직 공개본이 없는 문서예요.'}{' '}
              <Link to={path}>문서로 돌아가기</Link>
            </span>
          }
          title={
            <div className="write__head">
              <h1 className="write__title write__title--static">
                {doc.title}
                <span className="visually-hidden"> 편집</span>
              </h1>
            </div>
          }
        />
        <SaveBar
          summary={form.summary}
          onSummary={(summary) => update({ summary })}
          onSave={save}
          onCancel={() => navigate(path)}
          busy={busy}
          disabled={Boolean(conflict)}
          fieldError={errors.summary}
        />
      </div>
    </div>
  );
}
