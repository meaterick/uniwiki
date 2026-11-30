-- 복원 검증: 모든 행의 두 번째 값(problems)이 0이어야 한다.
SELECT '공개 참조가 같은 문서의 숨기지 않은 PUBLIC 버전' AS check_name, COUNT(*) AS problems
  FROM documents d LEFT JOIN document_revisions r ON r.id = d.public_revision_id
 WHERE d.public_revision_id IS NOT NULL
   AND (r.id IS NULL OR r.document_id <> d.id OR r.visibility <> 'PUBLIC' OR r.is_hidden = 1)
UNION ALL
SELECT '공개 참조 = 숨기지 않은 최신 PUBLIC 버전', COUNT(*)
  FROM documents d
 WHERE NOT (d.public_revision_id <=> (SELECT MAX(r.id) FROM document_revisions r
                                        WHERE r.document_id = d.id AND r.visibility = 'PUBLIC' AND r.is_hidden = 0))
UNION ALL
SELECT '검색 색인에 비공개·숨김 문서 없음', COUNT(*)
  FROM document_search s JOIN documents d ON d.id = s.document_id
 WHERE d.status <> 'ACTIVE' OR d.public_revision_id IS NULL OR d.public_revision_id <> s.revision_id
UNION ALL
SELECT '공개 문서가 모두 검색 색인에 있음', COUNT(*)
  FROM documents d LEFT JOIN document_search s ON s.document_id = d.id
 WHERE d.status = 'ACTIVE' AND d.public_revision_id IS NOT NULL AND s.document_id IS NULL
UNION ALL
SELECT '버전에 연결된 이미지가 모두 있음', COUNT(*)
  FROM revision_media rm LEFT JOIN media m ON m.id = rm.media_id WHERE m.id IS NULL
UNION ALL
SELECT '이미지 처리본 해시 일치', COUNT(*) FROM media WHERE SHA2(data, 256) <> sha256
UNION ALL
SELECT '문서별 최신 버전 번호 일치', COUNT(*)
  FROM documents d
 WHERE d.latest_revision_number <> (SELECT COALESCE(MAX(r.revision_number), 0) FROM document_revisions r WHERE r.document_id = d.id)
UNION ALL
SELECT '운영 조치 처리자 존재', COUNT(*)
  FROM moderation_actions a LEFT JOIN users u ON u.id = a.actor_id WHERE u.id IS NULL;
