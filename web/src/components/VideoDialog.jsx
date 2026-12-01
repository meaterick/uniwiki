// YouTube 영상 주소 입력 창(두 편집기 공통)
import { useState } from 'react';
import { parseVideoUrl } from '@uniwiki/shared';
import { Dialog, FieldError } from './ui.jsx';

export function VideoDialog({ open, initialUrl = '', onClose, onInsert }) {
  return (
    <Dialog open={open} onClose={onClose} labelledBy="video-title">
      <VideoForm initialUrl={initialUrl} onClose={onClose} onInsert={onInsert} />
    </Dialog>
  );
}

function VideoForm({ initialUrl, onClose, onInsert }) {
  const [url, setUrl] = useState(initialUrl);
  const [error, setError] = useState(null);

  function submit(event) {
    event.preventDefault();
    const value = url.trim();
    if (!parseVideoUrl(value)) {
      setError('YouTube 영상 주소만 넣을 수 있어요. 예: https://youtu.be/영상ID');
      return;
    }
    onInsert(value);
  }

  return (
    <form onSubmit={submit}>
      <h2 id="video-title">{initialUrl ? 'YouTube 영상 주소 바꾸기' : 'YouTube 영상 넣기'}</h2>
      <div className="field">
        <label htmlFor="video-url">영상 주소</label>
        <input
          id="video-url"
          className="input"
          type="url"
          placeholder="https://youtu.be/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={Boolean(error)}
          autoFocus
        />
        <p className="field__hint">주소는 그대로 저장되고, 문서에서는 영상 플레이어로 보입니다. 시작 시각(?t=90)도 쓸 수 있어요.</p>
        <FieldError message={error} />
      </div>
      <div className="btn-row">
        <button className="btn btn--primary" type="submit">
          {initialUrl ? '바꾸기' : '넣기'}
        </button>
        <button className="btn btn--quiet" type="button" onClick={onClose}>
          취소
        </button>
      </div>
    </form>
  );
}
