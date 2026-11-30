import { useState } from 'react';
import { LIMITS, REPORT_REASONS, REPORT_REASON_LABELS, URGENT_REPORT_REASONS } from '@uniwiki/shared';
import { api } from '../api.js';
import { useToast } from '../app-state.jsx';
import { Dialog, FieldError } from './ui.jsx';

export function ReportDialog({ open, onClose, documentId, revision }) {
  const toast = useToast();
  const [reasonCode, setReasonCode] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (!reasonCode) {
      setError({ fields: { reasonCode: '신고 사유를 골라 주세요.' } });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.post('/api/reports', {
        documentId,
        revisionId: revision.id,
        reasonCode,
        description: description.trim() || null,
      });
      toast(result.duplicate ? '이미 이 버전을 신고하셨어요. 한 번만 집계됩니다.' : '신고를 접수했습니다. 운영자가 검토합니다.');
      setReasonCode('');
      setDescription('');
      onClose();
    } catch (err) {
      setError({ message: err.message, fields: err.fields });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} labelledBy="report-title">
      <form onSubmit={submit} noValidate>
        <h2 id="report-title">r{revision?.number} 버전 신고</h2>
        <p className="field__hint" style={{ marginBottom: 16 }}>
          신고는 이 버전을 대상으로 접수됩니다. 서로 다른 회원의 신고가 3건 모이면 운영자가 검토하고, 개인정보 노출과 명예훼손은
          1건부터 바로 검토합니다. 신고만으로 글이 지워지지는 않습니다.
        </p>
        <fieldset className="radio-list" aria-describedby="reason-error">
          <legend className="field__label" style={{ marginBottom: 8, fontWeight: 600 }}>
            신고 사유
          </legend>
          {REPORT_REASONS.map((code) => (
            <label key={code}>
              <input type="radio" name="reason" value={code} checked={reasonCode === code} onChange={() => setReasonCode(code)} />
              <span>{REPORT_REASON_LABELS[code]}</span>
              {URGENT_REPORT_REASONS.includes(code) && <span className="badge badge--warn">바로 검토</span>}
            </label>
          ))}
        </fieldset>
        <FieldError id="reason-error" message={error?.fields?.reasonCode} />
        <div className="field" style={{ marginTop: 16 }}>
          <label htmlFor="report-description">설명 (선택)</label>
          <textarea
            id="report-description"
            className="textarea"
            rows={3}
            maxLength={LIMITS.REPORT_DESCRIPTION_MAX}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="어느 부분이 왜 문제인지 적어 주시면 검토가 빨라집니다."
          />
          <FieldError message={error?.fields?.description} />
        </div>
        {error?.message && !error.fields && <p className="notice notice--error">{error.message}</p>}
        <div className="btn-row">
          <button className="btn btn--primary" type="submit" disabled={busy}>
            {busy ? '보내는 중…' : '신고하기'}
          </button>
          <button className="btn btn--quiet" type="button" onClick={onClose}>
            취소
          </button>
        </div>
      </form>
    </Dialog>
  );
}
