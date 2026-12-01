// API 호출 공통 처리. 서버 오류는 ApiError(status, code, message, details)로 바꾼다.
import { ERROR_MESSAGES } from '@uniwiki/shared';

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message || ERROR_MESSAGES[code] || '요청을 처리하지 못했습니다.');
    this.status = status;
    this.code = code;
    this.details = details;
  }

  get fields() {
    return this.details?.fields ?? {};
  }
}

async function request(method, url, { body, form, signal, headers } = {}) {
  const init = { method, credentials: 'same-origin', signal, headers: { Accept: 'application/json', ...headers } };
  if (form) init.body = form;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['Content-Type'] = 'application/json';
  }
  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(0, 'NETWORK_ERROR', '서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  }
  if (response.status === 204) return null;
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await response.json() : null;
  if (!response.ok) {
    const error = data?.error ?? {};
    throw new ApiError(response.status, error.code ?? `HTTP_${response.status}`, error.message, error.details);
  }
  return data;
}

export const api = {
  get: (url, options) => request('GET', url, options),
  post: (url, body, options) => request('POST', url, { ...options, body }),
  patch: (url, body, options) => request('PATCH', url, { ...options, body }),
  put: (url, body, options) => request('PUT', url, { ...options, body }),
  delete: (url, body, options) => request('DELETE', url, { ...options, body }),
  upload: (url, form, options) => request('POST', url, { ...options, form }),
  blob: async (url) => {
    const response = await fetch(url, { credentials: 'same-origin' });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new ApiError(response.status, data?.error?.code ?? 'NOT_FOUND', data?.error?.message);
    }
    return response.blob();
  },
};

export function qs(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}
