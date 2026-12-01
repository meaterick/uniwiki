// 작은 공용 화면 요소
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { MEMBER_TYPE_LABELS, universityPath } from '@uniwiki/shared';

export function themeStyle(university) {
  if (!university?.theme) return undefined;
  return {
    '--accent': university.theme.primary,
    '--accent-2': university.theme.secondary ?? '#ffffff',
  };
}

export function Patch({ university, size = 'normal' }) {
  const mono = university.monogram || (university.shortName ?? university.name).slice(0, 2);
  const pattern = university.theme?.pattern && university.theme.pattern !== 'none' ? `pattern-${university.theme.pattern}` : '';
  return (
    <span
      className={`patch ${size === 'small' ? 'patch--small' : size === 'large' ? 'patch--large' : ''} ${pattern}`}
      style={themeStyle(university)}
      aria-hidden="true"
    >
      <span className="patch__mono">{mono}</span>
    </span>
  );
}

/** 문서·이력 화면 위의 대학 띠 */
export function UniversityStrip({ university, children }) {
  const pattern = university.theme?.pattern && university.theme.pattern !== 'none' ? `pattern-${university.theme.pattern}` : '';
  return (
    <div className={`univ-strip ${pattern}`} style={themeStyle(university)}>
      <div className="container univ-strip__inner">
        <Link to={universityPath(university.slug)}>
          <Patch university={university} size="small" />
          <span>{university.name}</span>
        </Link>
        {children}
      </div>
    </div>
  );
}

export function MemberBadge({ type }) {
  if (!type) return null;
  return <span className="badge badge--member">{MEMBER_TYPE_LABELS[type] ?? type}</span>;
}

export function Author({ author }) {
  return (
    <span>
      {author.nickname} <MemberBadge type={author.badge} />
    </span>
  );
}

export function Loading({ label = '불러오는 중…' }) {
  return (
    <div className="loading" role="status">
      {label}
    </div>
  );
}

export function ErrorState({ error, children }) {
  return (
    <div className="container">
      <div className="notice notice--error" role="alert" style={{ marginTop: 32 }}>
        <p>
          <strong>{error?.message ?? '문제가 생겼습니다.'}</strong>
        </p>
        {children}
      </div>
    </div>
  );
}

export function FieldError({ id, message }) {
  if (!message) return null;
  return (
    <p className="field__error" id={id}>
      {message}
    </p>
  );
}

export function Pagination({ page, hasNext, onChange }) {
  if (page === 1 && !hasNext) return null;
  return (
    <nav className="pagination" aria-label="페이지">
      <button type="button" className="btn btn--small" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        이전
      </button>
      <span className="btn btn--small btn--quiet" aria-current="page">
        {page}쪽
      </span>
      <button type="button" className="btn btn--small" disabled={!hasNext} onClick={() => onChange(page + 1)}>
        다음
      </button>
    </nav>
  );
}

/** 네이티브 <dialog> 기반 대화상자. open이 바뀌면 열고 닫는다. */
export function Dialog({ open, onClose, labelledBy, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  // 열린 채로 화면에서 사라지면 닫아서 초점을 원래 자리로 돌려준다.
  useEffect(
    () => () => {
      if (ref.current?.open) ref.current.close();
    },
    [],
  );
  return (
    <dialog ref={ref} className="dialog" aria-labelledby={labelledBy} onClose={onClose} onCancel={onClose}>
      <div className="dialog__body">{open ? children : null}</div>
    </dialog>
  );
}
