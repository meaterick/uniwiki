import { LIMITS } from './constants.js';

// URL·위키 링크 문법과 충돌하는 문자는 제목에 쓸 수 없다.
const FORBIDDEN_CHARS = /[/\\?#%<>[\]{}|"`^\u0000-\u001f\u007f]/;

/** 제목 비교·저장용 정규화: 유니코드 NFC, 연속 공백 하나로, 앞뒤 공백 제거 */
export function normalizeTitle(input) {
  return String(input ?? '')
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** 정규화된 제목을 검사해 오류 코드 또는 null을 돌려준다. */
export function validateTitle(title) {
  if (!title) return 'TITLE_REQUIRED';
  if ([...title].length > LIMITS.TITLE_MAX) return 'TITLE_TOO_LONG';
  if (FORBIDDEN_CHARS.test(title)) return 'TITLE_INVALID_CHARS';
  if (title.startsWith('.')) return 'TITLE_INVALID_CHARS';
  return null;
}

export const TITLE_ERROR_MESSAGES = {
  TITLE_REQUIRED: '제목을 입력해 주세요.',
  TITLE_TOO_LONG: `제목은 ${LIMITS.TITLE_MAX}자 이하로 입력해 주세요.`,
  TITLE_INVALID_CHARS: '제목에 / \\ ? # % < > [ ] { } | " ` ^ 문자는 쓸 수 없고, 마침표로 시작할 수 없습니다.',
};

export function universityPath(universitySlug) {
  return `/u/${encodeURIComponent(universitySlug)}`;
}

export function documentPath(universitySlug, title, suffix = '') {
  return `${universityPath(universitySlug)}/w/${encodeURIComponent(title)}${suffix}`;
}

// 닉네임: 한글·영문·숫자·밑줄, 2~20자
const NICKNAME_PATTERN = /^[\p{Script=Hangul}A-Za-z0-9_]+$/u;

export function normalizeNickname(input) {
  return String(input ?? '').normalize('NFC').trim();
}

export function validateNickname(nickname) {
  const length = [...nickname].length;
  if (length < LIMITS.NICKNAME_MIN || length > LIMITS.NICKNAME_MAX) return 'NICKNAME_LENGTH';
  if (!NICKNAME_PATTERN.test(nickname)) return 'NICKNAME_INVALID_CHARS';
  return null;
}

export const NICKNAME_ERROR_MESSAGES = {
  NICKNAME_LENGTH: `닉네임은 ${LIMITS.NICKNAME_MIN}~${LIMITS.NICKNAME_MAX}자로 입력해 주세요.`,
  NICKNAME_INVALID_CHARS: '닉네임에는 한글, 영문, 숫자, 밑줄(_)만 쓸 수 있습니다.',
};
