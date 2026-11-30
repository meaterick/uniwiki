import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTitle,
  validateTitle,
  documentPath,
  normalizeNickname,
  validateNickname,
  parseVideoUrl,
  videoEmbedUrl,
} from '../src/index.js';

test('제목 정규화와 검사', () => {
  assert.equal(normalizeTitle('  중앙   도서관\t'), '중앙 도서관');
  // 자모가 분리된 입력(NFD)도 같은 제목이 된다
  assert.equal(normalizeTitle('도서관'.normalize('NFD')), '도서관');
  assert.equal(validateTitle(''), 'TITLE_REQUIRED');
  assert.equal(validateTitle('a/b'), 'TITLE_INVALID_CHARS');
  assert.equal(validateTitle('[[x]]'), 'TITLE_INVALID_CHARS');
  assert.equal(validateTitle('..'), 'TITLE_INVALID_CHARS');
  assert.equal(validateTitle('가'.repeat(101)), 'TITLE_TOO_LONG');
  assert.equal(validateTitle('학생식당: 메뉴 (2026)'), null);
  assert.equal(documentPath('snu', 'A B'), '/u/snu/w/A%20B');
});

test('닉네임 검사', () => {
  assert.equal(validateNickname(normalizeNickname(' 관악_새내기 ')), null);
  assert.equal(validateNickname('a'), 'NICKNAME_LENGTH');
  assert.equal(validateNickname('공백 있음'), 'NICKNAME_INVALID_CHARS');
  assert.equal(validateNickname('<b>'), 'NICKNAME_INVALID_CHARS');
});

test('YouTube 주소 해석', () => {
  const id = 'dQw4w9WgXcQ';
  for (const url of [
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}`,
    `https://m.youtube.com/watch?v=${id}&feature=share`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
  ]) {
    assert.equal(parseVideoUrl(url)?.id, id, url);
  }
  assert.equal(parseVideoUrl(`https://youtu.be/${id}?t=90`).start, 90);
  assert.equal(parseVideoUrl(`https://youtu.be/${id}?t=1h2m3s`).start, 3723);
  assert.equal(parseVideoUrl('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseVideoUrl('https://www.youtube.com/watch?v=short'), null);
  assert.equal(parseVideoUrl('javascript:alert(1)'), null);
  assert.equal(
    videoEmbedUrl({ id, start: 5 }),
    `https://www.youtube-nocookie.com/embed/${id}?start=5`,
  );
});
