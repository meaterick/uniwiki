-- 로컬 개발 컨테이너 초기화: 통합 테스트용 DB를 하나 더 만든다.
CREATE DATABASE IF NOT EXISTS uniwiki_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
GRANT ALL PRIVILEGES ON uniwiki_test.* TO 'uniwiki'@'%';
FLUSH PRIVILEGES;
