import { useMemo } from 'react';
import { diffLines } from 'diff';

const CONTEXT = 3;

/** 줄 단위 비교. 바뀌지 않은 긴 구간은 접는다. */
export function DiffView({ oldText, newText, oldLabel = '이전', newLabel = '이후' }) {
  const rows = useMemo(() => {
    const parts = diffLines(oldText ?? '', newText ?? '');
    const out = [];
    parts.forEach((part, index) => {
      const lines = part.value.replace(/\n$/, '').split('\n');
      if (part.added || part.removed) {
        for (const line of lines) out.push({ kind: part.added ? 'add' : 'del', line });
        return;
      }
      const isFirst = index === 0;
      const isLast = index === parts.length - 1;
      if (lines.length <= CONTEXT * 2 + 1) {
        for (const line of lines) out.push({ kind: 'same', line });
        return;
      }
      const head = isFirst ? [] : lines.slice(0, CONTEXT);
      const tail = isLast ? [] : lines.slice(-CONTEXT);
      for (const line of head) out.push({ kind: 'same', line });
      out.push({ kind: 'fold', count: lines.length - head.length - tail.length });
      for (const line of tail) out.push({ kind: 'same', line });
    });
    return out;
  }, [oldText, newText]);

  const changed = rows.some((row) => row.kind === 'add' || row.kind === 'del');
  return (
    <div>
      <p className="field__hint" style={{ marginBottom: 6 }}>
        <span className="badge badge--danger">− {oldLabel}</span> <span className="badge badge--ok">+ {newLabel}</span>
      </p>
      {!changed ? (
        <p className="empty">두 버전의 내용이 같습니다.</p>
      ) : (
        <div className="diff" role="region" aria-label="버전 비교">
          {rows.map((row, i) =>
            row.kind === 'fold' ? (
              <span className="diff__fold" key={i}>
                바뀌지 않은 {row.count}줄
              </span>
            ) : (
              <span className={`diff__line ${row.kind === 'add' ? 'diff__line--add' : row.kind === 'del' ? 'diff__line--del' : ''}`} key={i}>
                {row.kind === 'add' && <span className="visually-hidden">추가: </span>}
                {row.kind === 'del' && <span className="visually-hidden">삭제: </span>}
                {row.line || ' '}
              </span>
            ),
          )}
        </div>
      )}
    </div>
  );
}
