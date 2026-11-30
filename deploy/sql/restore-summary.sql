-- 복원한 데이터 요약(운영 DB와 숫자를 비교해 본다)
SELECT
  (SELECT COUNT(*) FROM universities) AS universities,
  (SELECT COUNT(*) FROM users) AS users,
  (SELECT COUNT(*) FROM documents) AS documents,
  (SELECT COUNT(*) FROM documents WHERE status = 'HIDDEN') AS hidden_documents,
  (SELECT COUNT(*) FROM document_revisions) AS revisions,
  (SELECT COUNT(*) FROM document_revisions WHERE is_hidden = 1) AS hidden_revisions,
  (SELECT COUNT(*) FROM media) AS media,
  (SELECT COUNT(*) FROM media WHERE is_hidden = 1) AS hidden_media,
  (SELECT COUNT(*) FROM moderation_actions) AS moderation_actions,
  (SELECT MAX(created_at) FROM moderation_actions) AS last_moderation_at,
  (SELECT MAX(created_at) FROM document_revisions) AS last_revision_at;
