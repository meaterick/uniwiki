const dateTime = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
const dateOnly = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'long' });
const relative = new Intl.RelativeTimeFormat('ko-KR', { numeric: 'auto' });

export function formatDateTime(value) {
  return value ? dateTime.format(new Date(value)) : '';
}

export function formatDate(value) {
  return value ? dateOnly.format(new Date(value)) : '';
}

/** '3분 전', '어제' 같은 상대 시각. 7일이 넘으면 날짜로 쓴다. */
export function timeAgo(value) {
  if (!value) return '';
  const diff = (new Date(value).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return '방금';
  if (abs < 3600) return relative.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return relative.format(Math.round(diff / 3600), 'hour');
  if (abs < 7 * 86400) return relative.format(Math.round(diff / 86400), 'day');
  return dateOnly.format(new Date(value));
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function formatCount(n) {
  return new Intl.NumberFormat('ko-KR').format(n ?? 0);
}
