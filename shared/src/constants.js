// 서버와 프론트가 함께 쓰는 상수. 값을 바꾸면 DB ENUM(마이그레이션)도 함께 바꿔야 한다.

export const DOC_TYPES = ['GENERAL', 'PROFESSOR'];
export const DOC_TYPE_LABELS = {
  GENERAL: '일반 문서',
  PROFESSOR: '교수 문서',
};

// 학생 인증으로 받을 수 있는 신분. 모두 해당 대학 문서 편집 권한을 가진다.
export const MEMBER_TYPES = ['ADMITTED', 'ENROLLED', 'ON_LEAVE', 'GRADUATED'];
export const MEMBER_TYPE_LABELS = {
  ADMITTED: '합격생',
  ENROLLED: '재학생',
  ON_LEAVE: '휴학생',
  GRADUATED: '졸업생',
};

export const EVIDENCE_TYPES = [
  'ACCEPTANCE_LETTER',
  'ADMISSION_CERT',
  'ENROLLMENT_CERT',
  'LEAVE_CERT',
  'GRADUATION_CERT',
  'STUDENT_ID',
];
export const EVIDENCE_TYPE_LABELS = {
  ACCEPTANCE_LETTER: '합격증',
  ADMISSION_CERT: '입학증명서',
  ENROLLMENT_CERT: '재학증명서',
  LEAVE_CERT: '휴학증명서',
  GRADUATION_CERT: '졸업증명서',
  STUDENT_ID: '학생증',
};

export const VERIFICATION_STATUS_LABELS = {
  PENDING: '심사 대기',
  APPROVED: '승인',
  REJECTED: '반려',
  EXPIRED: '만료',
  CANCELLED: '취소',
};

export const REJECT_REASONS = [
  'NAME_MISMATCH',
  'UNIVERSITY_MISMATCH',
  'UNREADABLE',
  'INVALID_DOCUMENT',
  'STATUS_MISMATCH',
  'OTHER',
];
export const REJECT_REASON_LABELS = {
  NAME_MISMATCH: '신청 이름과 증빙의 이름이 다릅니다',
  UNIVERSITY_MISMATCH: '신청 대학과 증빙의 대학이 다릅니다',
  UNREADABLE: '증빙 내용을 알아볼 수 없습니다',
  INVALID_DOCUMENT: '인정되지 않는 증빙입니다',
  STATUS_MISMATCH: '신청한 신분과 증빙 내용이 다릅니다',
  OTHER: '기타',
};

export const REPORT_REASONS = [
  'PRIVACY',
  'DEFAMATION',
  'ABUSE',
  'FALSE_INFO',
  'SPAM',
  'COPYRIGHT',
  'OBSCENE',
  'OTHER',
];
export const REPORT_REASON_LABELS = {
  PRIVACY: '개인정보 노출',
  DEFAMATION: '명예훼손·권리침해',
  ABUSE: '욕설·비하·혐오',
  FALSE_INFO: '허위 정보',
  SPAM: '광고·도배',
  COPYRIGHT: '저작권 침해',
  OBSCENE: '음란·불법 정보',
  OTHER: '기타',
};
// 1건만 신고돼도 '긴급' 검토 건으로 등록하는 사유
export const URGENT_REPORT_REASONS = ['PRIVACY', 'DEFAMATION'];
// 서로 다른 인증 회원의 신고가 이 수에 도달하면 검토 건을 만든다
export const REPORT_THRESHOLD = 3;

export const MODERATION_ACTIONS = [
  'HIDE_REVISION',
  'UNHIDE_REVISION',
  'HIDE_DOCUMENT',
  'UNHIDE_DOCUMENT',
  'HIDE_MEDIA',
  'UNHIDE_MEDIA',
  'RESOLVE_CASE',
  'DISMISS_CASE',
];
export const MODERATION_ACTION_LABELS = {
  HIDE_REVISION: '버전 숨김',
  UNHIDE_REVISION: '버전 숨김 해제',
  HIDE_DOCUMENT: '문서 전체 숨김',
  UNHIDE_DOCUMENT: '문서 숨김 해제',
  HIDE_MEDIA: '이미지 숨김',
  UNHIDE_MEDIA: '이미지 숨김 해제',
  RESOLVE_CASE: '처리 완료',
  DISMISS_CASE: '기각',
};

export const LIMITS = {
  TITLE_MAX: 100,
  MARKDOWN_MAX: 100_000,
  SUMMARY_MAX: 200,
  NICKNAME_MIN: 2,
  NICKNAME_MAX: 20,
  NAME_MAX: 50,
  REPORT_DESCRIPTION_MAX: 1000,
  MODERATION_REASON_MAX: 2000,
  MEDIA_PER_REVISION_MAX: 30,
  SEARCH_QUERY_MAX: 100,
  PAGE_SIZE_DEFAULT: 20,
  PAGE_SIZE_MAX: 50,
};

// 프론트에서 구분해 처리하는 오류 코드와 기본 안내 문구
export const ERROR_MESSAGES = {
  AUTH_REQUIRED: '로그인이 필요합니다.',
  WRITE_FORBIDDEN: '이 대학 문서를 편집할 권한이 없습니다. 해당 대학 학생 인증이 필요합니다.',
  VERIFIED_MEMBER_REQUIRED: '학생 인증을 마친 회원만 이용할 수 있습니다.',
  ADMIN_REQUIRED: '운영자만 이용할 수 있습니다.',
  FORBIDDEN: '권한이 없습니다.',
  NOT_FOUND: '찾을 수 없습니다.',
  REVISION_CONFLICT: '편집하는 동안 다른 사람이 문서를 먼저 수정했습니다.',
  DOCUMENT_EXISTS: '같은 제목의 문서가 이미 있습니다.',
  DOCUMENT_LOCKED: '운영 정책에 따라 편집할 수 없는 문서입니다.',
  ALREADY_DECIDED: '이미 처리된 신청입니다.',
  VERIFICATION_PENDING: '이 대학에 대해 심사 중인 신청이 이미 있습니다.',
  NICKNAME_TAKEN: '이미 사용 중인 닉네임입니다.',
  EMAIL_TAKEN: '이미 가입된 이메일입니다.',
  SIGNUP_TICKET_INVALID: '가입 정보가 만료되었습니다. Google 로그인부터 다시 진행해 주세요.',
  VALIDATION_ERROR: '입력값을 확인해 주세요.',
  PAYLOAD_TOO_LARGE: '파일이 너무 큽니다.',
  UNSUPPORTED_MEDIA_TYPE: '지원하지 않는 파일 형식입니다.',
  RATE_LIMITED: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
  SERVER_BUSY: '서버가 바쁩니다. 잠시 후 다시 시도해 주세요.',
  BAD_ORIGIN: '허용되지 않은 요청입니다.',
  INTERNAL_ERROR: '일시적인 오류가 발생했습니다.',
};

export const VISIBILITY = {
  PUBLIC: 'PUBLIC',
  AUTHOR_ONLY: 'AUTHOR_ONLY',
};

export const FILTER_REASON_CODE = 'CONTENT_FILTERED';
