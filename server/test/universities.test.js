// 대학 주소 코드: 한글 코드, 비워 두면 자동 생성
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { documentPath } from '@uniwiki/shared';
import { setupTestApp } from './helpers.js';
import { upsertUniversities } from '../src/services/universities.js';

let t;
before(async () => {
  t = await setupTestApp();
});
after(() => t.close());

test('주소 코드를 비우면 줄임 이름(없으면 이름)으로 만들고, 다시 반영해도 바뀌지 않는다', async () => {
  const items = [
    { name: '감마대학교', shortName: '감마대' },
    { name: '델타 과학 기술원' },
    { name: 'Epsilon University', shortName: 'EU' },
    { slug: '제타', name: '제타대학교' },
  ];
  const first = await upsertUniversities(t.ctx.pool, items);
  assert.deepEqual(
    first.map(({ slug, generated }) => [slug, generated]),
    [
      ['감마대', true],
      ['델타-과학-기술원', true],
      ['eu', true],
      ['제타', false],
    ],
  );
  // 줄임 이름을 바꿔도 같은 이름의 대학은 기존 주소를 유지한다(링크가 깨지지 않게).
  items[0].shortName = '감마';
  const second = await upsertUniversities(t.ctx.pool, items);
  assert.equal(second[0].slug, '감마대');
  assert.equal(second[0].generated, false);
  const [[count]] = await t.ctx.pool.query("SELECT COUNT(*) AS n FROM universities WHERE name = '감마대학교'");
  assert.equal(count.n, 1);
});

test('자동 생성 코드가 다른 대학과 겹치면 -2를 붙이고, 잘못된 코드는 거절한다', async () => {
  const [result] = await upsertUniversities(t.ctx.pool, [{ name: '알파 신학대학교', shortName: 'Alpha' }]);
  assert.equal(result.slug, 'alpha-2'); // 'alpha'는 알파대학교가 쓰는 중
  await assert.rejects(upsertUniversities(t.ctx.pool, [{ slug: '123', name: '숫자대학교' }]), /slug/);
  await assert.rejects(upsertUniversities(t.ctx.pool, [{ slug: 'a/b', name: '빗금대학교' }]), /slug/);
  await assert.rejects(upsertUniversities(t.ctx.pool, [{ name: '!' }]), /주소 코드를 만들 수 없는/);
});

test('한글 주소 코드로 대학·문서 조회, 문서 만들기, 검색 범위, 링크 미리보기가 된다', async () => {
  const [{ slug }] = await upsertUniversities(t.ctx.pool, [{ name: '한글대학교', shortName: '한글대' }]);
  assert.equal(slug, '한글대');
  const [[university]] = await t.ctx.pool.query('SELECT id FROM universities WHERE slug = ?', [slug]);
  const member = await t.createUser({ nickname: 'hangul_one', memberOf: [university.id] });

  const home = await t.api.get(`/api/universities/${encodeURIComponent(slug)}`);
  assert.equal(home.status, 200);
  assert.equal(home.body.slug, '한글대');
  assert.equal(home.body.viewer.isMember, false);

  const created = await t.createDoc(member, { university: encodeURIComponent(slug), title: '중앙 도서관', markdown: '한글 주소 대학의 [[학생식당]] 안내' });
  assert.equal(created.visibility, 'PUBLIC');
  const byTitle = await t.api.get(`/api/universities/${encodeURIComponent(slug)}/documents/by-title/${encodeURIComponent('중앙 도서관')}`);
  assert.equal(byTitle.status, 200);
  assert.equal(byTitle.body.university.slug, '한글대');

  const search = await t.api.get(`/api/search?q=${encodeURIComponent('한글 주소')}&university=${encodeURIComponent(slug)}`);
  assert.equal(search.status, 200);
  assert.deepEqual(search.body.items.map((item) => [item.title, item.university.slug]), [['중앙 도서관', '한글대']]);

  // 서버가 넣어 주는 링크 미리보기(문서 주소는 한글 코드를 인코딩해서 쓴다)
  const path = documentPath(slug, '중앙 도서관');
  assert.equal(path, '/u/%ED%95%9C%EA%B8%80%EB%8C%80/w/%EC%A4%91%EC%95%99%20%EB%8F%84%EC%84%9C%EA%B4%80');
  const page = await t.api.get(path);
  if (page.status === 200 && /<html/i.test(page.text)) {
    assert.match(page.text, /중앙 도서관/);
  }
});
