-- UniWiki 첫 공개 스키마
-- ngram 전문 검색 색인은 불용어 목록을 쓰지 않는다(영문 a·i가 든 2글자 토큰이 모두 빠지는 문제 방지).
SET SESSION innodb_ft_enable_stopword = OFF;

CREATE TABLE universities (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(40) NOT NULL COMMENT 'URL용 대학 코드 (예: snu)',
  name VARCHAR(100) NOT NULL,
  short_name VARCHAR(40) NULL,
  theme_primary CHAR(7) NOT NULL DEFAULT '#2f5d8a',
  theme_secondary CHAR(7) NULL,
  theme_pattern VARCHAR(20) NOT NULL DEFAULT 'none' COMMENT 'none|dots|grid|diagonal|waves',
  tagline VARCHAR(100) NULL,
  monogram VARCHAR(6) NULL COMMENT '로고 대신 쓰는 짧은 글자 표식',
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_universities_slug (slug),
  UNIQUE KEY uq_universities_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email VARCHAR(254) NOT NULL,
  normalized_email VARCHAR(254) NOT NULL COMMENT '앞뒤 공백 제거 + 소문자',
  name VARCHAR(50) NOT NULL COMMENT '증빙 대조용 이름(비공개)',
  nickname VARCHAR(20) NOT NULL COMMENT '공개 작성자 표시',
  primary_university_id INT UNSIGNED NOT NULL COMMENT '가입 때 선택한 대학',
  role ENUM('USER','ADMIN') NOT NULL DEFAULT 'USER',
  status ENUM('ACTIVE','WITHDRAWN') NOT NULL DEFAULT 'ACTIVE',
  terms_agreed_at DATETIME(3) NOT NULL,
  privacy_agreed_at DATETIME(3) NOT NULL,
  last_login_at DATETIME(3) NULL,
  withdrawn_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_normalized_email (normalized_email),
  UNIQUE KEY uq_users_nickname (nickname),
  CONSTRAINT fk_users_primary_university FOREIGN KEY (primary_university_id) REFERENCES universities (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 외부 로그인 계정(Google). 카카오·네이버를 추가할 때 provider 값만 늘린다.
CREATE TABLE user_identities (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  provider VARCHAR(20) NOT NULL,
  provider_subject VARCHAR(255) NOT NULL,
  email_at_provider VARCHAR(254) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_used_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_identities_provider_subject (provider, provider_subject),
  UNIQUE KEY uq_identities_user_provider (user_id, provider),
  CONSTRAINT fk_identities_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 로그인 세션. 쿠키에는 임의 토큰을, DB에는 그 SHA-256만 저장한다.
CREATE TABLE sessions (
  id CHAR(64) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  expires_at DATETIME(3) NOT NULL,
  user_agent VARCHAR(255) NULL,
  PRIMARY KEY (id),
  KEY idx_sessions_user (user_id),
  KEY idx_sessions_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Google 로그인 진행 상태(state·PKCE·nonce). 10분 뒤 만료.
CREATE TABLE oauth_flows (
  id CHAR(64) NOT NULL COMMENT '브라우저 쿠키 값의 SHA-256',
  state VARCHAR(64) NOT NULL,
  code_verifier VARCHAR(128) NOT NULL,
  nonce VARCHAR(64) NOT NULL,
  return_to VARCHAR(500) NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_oauth_flows_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Google 인증은 끝났지만 아직 가입 정보를 입력하지 않은 상태. 30분 뒤 만료.
CREATE TABLE signup_tickets (
  id CHAR(64) NOT NULL COMMENT '브라우저 쿠키 값의 SHA-256',
  provider VARCHAR(20) NOT NULL,
  provider_subject VARCHAR(255) NOT NULL,
  email VARCHAR(254) NOT NULL,
  name_hint VARCHAR(100) NULL,
  return_to VARCHAR(500) NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_signup_tickets_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE verification_requests (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  university_id INT UNSIGNED NOT NULL,
  applicant_name VARCHAR(50) NOT NULL COMMENT '신청 시점 이름',
  member_type ENUM('ADMITTED','ENROLLED','ON_LEAVE','GRADUATED') NOT NULL COMMENT '신청한 신분',
  evidence_type ENUM('ACCEPTANCE_LETTER','ADMISSION_CERT','ENROLLMENT_CERT','LEAVE_CERT','GRADUATION_CERT','STUDENT_ID') NOT NULL,
  status ENUM('PENDING','APPROVED','REJECTED','EXPIRED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  approved_member_type ENUM('ADMITTED','ENROLLED','ON_LEAVE','GRADUATED') NULL,
  name_match TINYINT(1) NULL COMMENT '증빙 이름 일치 여부(심사 결과)',
  university_match TINYINT(1) NULL COMMENT '증빙 대학 일치 여부(심사 결과)',
  reject_reason_code VARCHAR(40) NULL,
  reject_reason_text VARCHAR(500) NULL,
  decided_by BIGINT UNSIGNED NULL,
  decided_at DATETIME(3) NULL,
  expires_at DATETIME(3) NOT NULL,
  evidence_storage_key VARCHAR(64) NOT NULL COMMENT '암호화 증빙 파일 이름(DB 밖 디렉터리)',
  evidence_mime VARCHAR(50) NOT NULL,
  evidence_size INT UNSIGNED NOT NULL,
  pending_flag TINYINT GENERATED ALWAYS AS (IF(status = 'PENDING', 1, NULL)) STORED,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_verification_one_pending (user_id, university_id, pending_flag),
  UNIQUE KEY uq_verification_storage_key (evidence_storage_key),
  KEY idx_verification_status (status, created_at),
  KEY idx_verification_expiry (status, expires_at),
  CONSTRAINT fk_verification_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_verification_university FOREIGN KEY (university_id) REFERENCES universities (id),
  CONSTRAINT fk_verification_decider FOREIGN KEY (decided_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 증빙 원본 삭제 작업. 심사 결정과 같은 트랜잭션에서 등록한다. 원본 파일은 DB 밖(암호화 디렉터리)에 있다.
CREATE TABLE evidence_deletions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  verification_request_id BIGINT UNSIGNED NOT NULL,
  storage_key VARCHAR(64) NOT NULL,
  trigger_reason ENUM('DECIDED','EXPIRED','CANCELLED','WITHDRAWN') NOT NULL,
  status ENUM('PENDING','DELETED','FAILED') NOT NULL DEFAULT 'PENDING',
  attempts INT UNSIGNED NOT NULL DEFAULT 0,
  last_error VARCHAR(500) NULL,
  next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  completed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_evidence_deletions_request (verification_request_id),
  KEY idx_evidence_deletions_due (status, next_attempt_at),
  CONSTRAINT fk_evidence_deletions_request FOREIGN KEY (verification_request_id) REFERENCES verification_requests (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 대학 소속. 여러 대학 동시 소속을 허용하고, 같은 대학은 한 행으로 관리한다.
CREATE TABLE memberships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  university_id INT UNSIGNED NOT NULL,
  member_type ENUM('ADMITTED','ENROLLED','ON_LEAVE','GRADUATED') NOT NULL,
  status ENUM('ACTIVE','REVOKED') NOT NULL DEFAULT 'ACTIVE',
  verification_request_id BIGINT UNSIGNED NOT NULL COMMENT '마지막으로 승인한 신청',
  verified_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  revoked_by BIGINT UNSIGNED NULL,
  revoke_reason VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_memberships_user_university (user_id, university_id),
  KEY idx_memberships_university (university_id, status),
  CONSTRAINT fk_memberships_user FOREIGN KEY (user_id) REFERENCES users (id),
  CONSTRAINT fk_memberships_university FOREIGN KEY (university_id) REFERENCES universities (id),
  CONSTRAINT fk_memberships_request FOREIGN KEY (verification_request_id) REFERENCES verification_requests (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE documents (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  university_id INT UNSIGNED NOT NULL,
  doc_type ENUM('GENERAL','PROFESSOR') NOT NULL,
  slug VARCHAR(100) NOT NULL COMMENT '정규화한 제목. 대학 안에서 고유',
  title VARCHAR(100) NOT NULL,
  status ENUM('ACTIVE','HIDDEN') NOT NULL DEFAULT 'ACTIVE' COMMENT '운영 상태(문서 전체 숨김)',
  public_revision_id BIGINT UNSIGNED NULL COMMENT '현재 공개 버전. 공개본이 없으면 NULL',
  latest_revision_number INT UNSIGNED NOT NULL DEFAULT 0,
  public_updated_at DATETIME(3) NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_documents_university_slug (university_id, slug),
  KEY idx_documents_list (university_id, status, doc_type, public_updated_at),
  CONSTRAINT fk_documents_university FOREIGN KEY (university_id) REFERENCES universities (id),
  CONSTRAINT fk_documents_creator FOREIGN KEY (created_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE document_revisions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  document_id BIGINT UNSIGNED NOT NULL,
  revision_number INT UNSIGNED NOT NULL,
  author_id BIGINT UNSIGNED NOT NULL,
  author_badge ENUM('ADMITTED','ENROLLED','ON_LEAVE','GRADUATED') NULL COMMENT '작성 당시 신분',
  base_revision_id BIGINT UNSIGNED NULL,
  restored_from_revision_id BIGINT UNSIGNED NULL,
  markdown MEDIUMTEXT NOT NULL,
  summary VARCHAR(200) NULL,
  visibility ENUM('PUBLIC','AUTHOR_ONLY') NOT NULL,
  filter_reason_code VARCHAR(40) NULL,
  is_hidden TINYINT(1) NOT NULL DEFAULT 0 COMMENT '운영자 숨김',
  char_count INT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_revisions_document_number (document_id, revision_number),
  UNIQUE KEY uq_revisions_document_id (document_id, id),
  KEY idx_revisions_public (document_id, visibility, is_hidden, id),
  KEY idx_revisions_author (author_id, created_at),
  CONSTRAINT fk_revisions_document FOREIGN KEY (document_id) REFERENCES documents (id),
  CONSTRAINT fk_revisions_author FOREIGN KEY (author_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 공개 버전 참조는 같은 문서의 버전이어야 한다(복합 외래 키). 공개 가능 여부는 서비스 코드가 같은 트랜잭션에서 확인한다.
ALTER TABLE documents
  ADD CONSTRAINT fk_documents_public_revision
  FOREIGN KEY (id, public_revision_id) REFERENCES document_revisions (document_id, id);

CREATE TABLE media (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  uploader_id BIGINT UNSIGNED NOT NULL,
  mime VARCHAR(40) NOT NULL,
  byte_size INT UNSIGNED NOT NULL,
  width INT UNSIGNED NOT NULL,
  height INT UNSIGNED NOT NULL,
  original_format VARCHAR(20) NOT NULL,
  original_byte_size INT UNSIGNED NOT NULL,
  sha256 CHAR(64) NOT NULL,
  data MEDIUMBLOB NOT NULL COMMENT '리사이즈·재인코딩하고 메타데이터를 제거한 처리본',
  is_hidden TINYINT(1) NOT NULL DEFAULT 0,
  first_linked_at DATETIME(3) NULL COMMENT '처음 문서 버전에 연결된 시각. NULL이면 임시 업로드',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_media_uploader (uploader_id, created_at),
  KEY idx_media_unlinked (first_linked_at, created_at),
  CONSTRAINT fk_media_uploader FOREIGN KEY (uploader_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE revision_media (
  revision_id BIGINT UNSIGNED NOT NULL,
  media_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (revision_id, media_id),
  KEY idx_revision_media_media (media_id),
  CONSTRAINT fk_revision_media_revision FOREIGN KEY (revision_id) REFERENCES document_revisions (id),
  CONSTRAINT fk_revision_media_media FOREIGN KEY (media_id) REFERENCES media (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 검색 색인: 공개 상태 문서의 현재 공개 버전만 담는다. 공개 참조를 바꾸는 트랜잭션에서 함께 갱신한다.
CREATE TABLE document_search (
  document_id BIGINT UNSIGNED NOT NULL,
  university_id INT UNSIGNED NOT NULL,
  doc_type ENUM('GENERAL','PROFESSOR') NOT NULL,
  revision_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(100) NOT NULL,
  body_text MEDIUMTEXT NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (document_id),
  KEY idx_search_university (university_id),
  FULLTEXT KEY ft_search_title (title) WITH PARSER ngram,
  FULLTEXT KEY ft_search_all (title, body_text) WITH PARSER ngram,
  CONSTRAINT fk_search_document FOREIGN KEY (document_id) REFERENCES documents (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE review_cases (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  document_id BIGINT UNSIGNED NOT NULL,
  revision_id BIGINT UNSIGNED NOT NULL,
  status ENUM('OPEN','RESOLVED','DISMISSED') NOT NULL DEFAULT 'OPEN',
  trigger_type ENUM('THRESHOLD','URGENT') NOT NULL,
  is_urgent TINYINT(1) NOT NULL DEFAULT 0,
  report_count INT UNSIGNED NOT NULL DEFAULT 0,
  opened_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_at DATETIME(3) NULL,
  closed_by BIGINT UNSIGNED NULL,
  resolution_note VARCHAR(2000) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_review_cases_revision (revision_id),
  KEY idx_review_cases_queue (status, is_urgent, opened_at),
  CONSTRAINT fk_review_cases_revision FOREIGN KEY (document_id, revision_id) REFERENCES document_revisions (document_id, id),
  CONSTRAINT fk_review_cases_closer FOREIGN KEY (closed_by) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 신고는 버전 단위로 집계한다. 같은 회원이 같은 버전을 다시 신고해도 한 번만 센다.
CREATE TABLE reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reporter_id BIGINT UNSIGNED NOT NULL,
  document_id BIGINT UNSIGNED NOT NULL,
  revision_id BIGINT UNSIGNED NOT NULL,
  reason_code ENUM('PRIVACY','DEFAMATION','ABUSE','FALSE_INFO','SPAM','COPYRIGHT','OBSCENE','OTHER') NOT NULL,
  description VARCHAR(1000) NULL,
  is_urgent TINYINT(1) NOT NULL DEFAULT 0,
  review_case_id BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_reports_reporter_revision (reporter_id, revision_id),
  KEY idx_reports_revision (revision_id, created_at),
  KEY idx_reports_case (review_case_id),
  CONSTRAINT fk_reports_revision FOREIGN KEY (document_id, revision_id) REFERENCES document_revisions (document_id, id),
  CONSTRAINT fk_reports_reporter FOREIGN KEY (reporter_id) REFERENCES users (id),
  CONSTRAINT fk_reports_case FOREIGN KEY (review_case_id) REFERENCES review_cases (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE moderation_actions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_id BIGINT UNSIGNED NOT NULL,
  action_type ENUM('HIDE_REVISION','UNHIDE_REVISION','HIDE_DOCUMENT','UNHIDE_DOCUMENT','HIDE_MEDIA','UNHIDE_MEDIA','RESOLVE_CASE','DISMISS_CASE') NOT NULL,
  review_case_id BIGINT UNSIGNED NULL,
  document_id BIGINT UNSIGNED NULL,
  revision_id BIGINT UNSIGNED NULL,
  media_id BIGINT UNSIGNED NULL,
  reason VARCHAR(2000) NOT NULL COMMENT '조치 근거',
  policy_ref VARCHAR(100) NULL COMMENT '적용한 약관·운영정책 조항',
  public_revision_before BIGINT UNSIGNED NULL,
  public_revision_after BIGINT UNSIGNED NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_moderation_case (review_case_id),
  KEY idx_moderation_document (document_id, created_at),
  CONSTRAINT fk_moderation_actor FOREIGN KEY (actor_id) REFERENCES users (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- 감사 이벤트(가입·로그인·증빙 열람·심사·삭제·운영 조치). 개인정보·요청 본문은 넣지 않는다.
CREATE TABLE audit_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_id BIGINT UNSIGNED NULL,
  event_type VARCHAR(50) NOT NULL,
  target_type VARCHAR(30) NULL,
  target_id BIGINT UNSIGNED NULL,
  metadata JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_audit_type_time (event_type, created_at),
  KEY idx_audit_actor_time (actor_id, created_at),
  KEY idx_audit_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
