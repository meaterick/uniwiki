// W-04 이미지·외부 영상, W-05 대학별·전체 검색, 12절 "비공개 버전과 이미지"
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { jpegWithExif, pngBuffer, setupTestApp } from './helpers.js';

let t;
let author;
let editor;
let outsider;
let admin;

before(async () => {
  t = await setupTestApp({ env: { MEDIA_MAX_UPLOAD_BYTES: String(2 * 1024 * 1024), MEDIA_MAX_DIMENSION: '1000' } });
  author = await t.createUser({ nickname: 'media_author', memberOf: [1] });
  editor = await t.createUser({ nickname: 'media_editor', memberOf: [1] });
  outsider = await t.createUser({ nickname: 'outsider', memberOf: [2] });
  admin = await t.createUser({ nickname: 'media_admin', role: 'ADMIN' });
});
after(() => t.close());

async function upload(user, buffer, name = 'photo.jpg') {
  return t.api.upload('/api/media', 'file', buffer, name, {}, user);
}

describe('W-04 이미지 업로드와 처리', () => {
  test('형식을 검사하고 리사이즈·WebP 재인코딩하며 메타데이터를 지운다', async () => {
    const original = await jpegWithExif({ width: 2400, height: 1600 });
    assert.ok((await sharp(original).metadata()).exif, '원본에는 EXIF가 있어야 한다');
    const res = await upload(author, original);
    assert.equal(res.status, 201);
    assert.equal(res.body.mime, 'image/webp');
    assert.equal(res.body.width, 1000);
    assert.equal(res.body.height, 667);

    const image = await t.api.get(`/api/media/${res.body.id}`, author).buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    assert.equal(image.status, 200);
    assert.equal(image.headers['content-type'], 'image/webp');
    const meta = await sharp(image.body).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.exif, undefined);
    assert.equal(meta.icc, undefined);
    assert.ok(!image.body.includes(Buffer.from('GPS-Leak-9000')));
  });

  test('이미지가 아닌 파일·SVG는 415, 크기 초과는 413, 미인증 회원은 403', async () => {
    const text = await upload(author, Buffer.from('hello world'), 'a.jpg');
    assert.equal(text.status, 415);
    const svg = await upload(author, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'), 'a.svg');
    assert.equal(svg.status, 415);
    const big = await upload(author, Buffer.alloc(3 * 1024 * 1024, 1), 'big.jpg');
    assert.equal(big.status, 413);
    const unverified = await t.createUser({ nickname: 'no_member' });
    const res = await upload(unverified, await pngBuffer());
    assert.equal(res.status, 403);
  });

  test('업로드 직후(문서 연결 전)에는 올린 사람만 볼 수 있다', async () => {
    const res = await upload(author, await pngBuffer());
    const url = `/api/media/${res.body.id}`;
    assert.equal((await t.api.get(url, author)).status, 200);
    assert.equal((await t.api.get(url)).status, 404);
    assert.equal((await t.api.get(url, editor)).status, 404);
    assert.equal((await t.api.get(url, author)).headers['cache-control'], 'private, no-cache');
  });

  test('본문에서 쓰는 이미지와 첨부 목록이 일치해야 저장된다', async () => {
    const img = await upload(author, await pngBuffer());
    const mismatch = await t.api.post(
      '/api/universities/alpha/documents',
      { title: '첨부불일치', markdown: `![사진](/api/media/${img.body.id})`, attachmentIds: [] },
      author,
    );
    assert.equal(mismatch.status, 422);
    assert.deepEqual(mismatch.body.error.details.missing, [img.body.id]);

    // 남이 올린(연결 전) 이미지는 쓸 수 없다
    const stolen = await t.api.post(
      '/api/universities/alpha/documents',
      { title: '남의이미지', markdown: `![사진](/api/media/${img.body.id})`, attachmentIds: [img.body.id] },
      editor,
    );
    assert.equal(stolen.status, 422);
    assert.deepEqual(stolen.body.error.details.invalid, [img.body.id]);
  });

  test('공개 버전에 연결되면 누구나 보고, 다른 편집자도 기존 이미지를 유지할 수 있다', async () => {
    const img = await upload(author, await pngBuffer());
    const markdown = `# 캠퍼스 지도\n![지도](/api/media/${img.body.id})`;
    const doc = await t.createDoc(author, { title: '캠퍼스지도', markdown, attachmentIds: [img.body.id] });
    const view = await t.api.get(`/api/media/${img.body.id}`);
    assert.equal(view.status, 200);
    assert.equal(view.headers['cache-control'], 'public, no-cache');
    const etag = view.headers.etag;
    const revalidate = await t.api.get(`/api/media/${img.body.id}`).set('If-None-Match', etag);
    assert.equal(revalidate.status, 304);

    const edit = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: `${markdown}\n추가 설명`, attachmentIds: [img.body.id] },
      editor,
    );
    assert.equal(edit.status, 200);
    const detail = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.deepEqual(detail.body.revision.attachmentIds, [img.body.id]);
  });

  test('필터에 걸린 최초 작성본에서만 참조하는 이미지는 작성자 외에 볼 수 없다', async () => {
    const img = await upload(author, await pngBuffer());
    const res = await t.api.post(
      '/api/universities/alpha/documents',
      { title: '비공개이미지', markdown: `씨발 사진\n![사진](/api/media/${img.body.id})`, attachmentIds: [img.body.id] },
      author,
    );
    assert.equal(res.body.visibility, 'AUTHOR_ONLY');
    const url = `/api/media/${img.body.id}`;
    assert.equal((await t.api.get(url, author)).status, 200);
    assert.equal((await t.api.get(url)).status, 404);
    assert.equal((await t.api.get(url, editor)).status, 404);
    assert.equal((await t.api.get(url, admin)).status, 200);
    const search = await t.api.get(`/api/search?q=${encodeURIComponent('비공개이미지')}`);
    assert.equal(search.body.items.length, 0);
  });

  test('운영자가 이미지 자체를 숨기면 모든 버전에서 접근이 막히고, 공개 연결이 사라지면 캐시도 무효가 된다', async () => {
    const img = await upload(author, await pngBuffer());
    const doc = await t.createDoc(author, { title: '이미지숨김', markdown: `![a](/api/media/${img.body.id})`, attachmentIds: [img.body.id] });
    const url = `/api/media/${img.body.id}`;
    const first = await t.api.get(url);
    assert.equal(first.status, 200);

    await t.api.post('/api/admin/moderation-actions', { actionType: 'HIDE_MEDIA', mediaId: img.body.id, reason: '초상권 침해' }, admin);
    assert.equal((await t.api.get(url)).status, 404);
    assert.equal((await t.api.get(url, author)).status, 404);
    // 이전에 받은 ETag로 재검증해도 304가 아니라 404
    assert.equal((await t.api.get(url).set('If-None-Match', first.headers.etag)).status, 404);
    await t.api.post('/api/admin/moderation-actions', { actionType: 'UNHIDE_MEDIA', mediaId: img.body.id, reason: '오인 신고' }, admin);
    assert.equal((await t.api.get(url)).status, 200);

    // 공개 버전을 숨겨 공개 연결이 사라지면 비회원 접근도 끊긴다
    await t.api.post('/api/admin/moderation-actions', { actionType: 'HIDE_DOCUMENT', documentId: doc.documentId, reason: '검토' }, admin);
    assert.equal((await t.api.get(url).set('If-None-Match', first.headers.etag)).status, 404);
  });

  test('YouTube는 외부 URL만 저장하고 다른 영상 서비스는 링크로 남는다', async () => {
    const doc = await t.createDoc(author, {
      title: '홍보영상',
      markdown: '학교 소개\n\nhttps://youtu.be/dQw4w9WgXcQ\n\nhttps://vimeo.com/123456',
    });
    const view = await t.api.get(`/api/documents/${doc.documentId}`);
    assert.match(view.body.revision.markdown, /https:\/\/youtu\.be\/dQw4w9WgXcQ/);
    assert.deepEqual(view.body.revision.attachmentIds, []);
  });
});

describe('W-05 검색', () => {
  before(async () => {
    const betaUser = await t.createUser({ nickname: 'beta_writer', memberOf: [2] });
    await t.createDoc(author, { university: 'alpha', title: '중앙도서관 이용 안내', markdown: '열람실 좌석 예약은 앱에서 합니다. 시험기간에는 24시간 운영.' });
    await t.createDoc(author, { university: 'alpha', title: '학생식당', markdown: '중앙도서관 지하 1층에 학생식당이 있다.' });
    await t.createDoc(betaUser, { university: 'beta', title: '베타 도서관', markdown: '중앙도서관은 정문 옆. 열람실 좌석은 선착순.' });
    await t.createDoc(betaUser, { university: 'beta', title: '동아리 박람회', markdown: 'Club fair is in March. AI 동아리 인기.' });
  });

  test('제목·본문에서 한국어 검색이 되고 제목 일치가 먼저 나온다', async () => {
    const res = await t.api.get(`/api/search?q=${encodeURIComponent('중앙도서관')}`);
    assert.equal(res.status, 200);
    const titles = res.body.items.map((i) => i.title);
    assert.equal(titles[0], '중앙도서관 이용 안내');
    assert.ok(titles.includes('학생식당'));
    assert.ok(titles.includes('베타 도서관'));
    const hit = res.body.items.find((i) => i.title === '학생식당');
    assert.match(hit.snippet, /중앙도서관/);
  });

  test('여러 단어는 모두 포함한 문서만, 선택한 대학 범위만 찾는다', async () => {
    const both = await t.api.get(`/api/search?q=${encodeURIComponent('열람실 좌석')}`);
    assert.deepEqual(both.body.items.map((i) => i.title).sort(), ['베타 도서관', '중앙도서관 이용 안내']);
    const alphaOnly = await t.api.get(`/api/search?q=${encodeURIComponent('열람실 좌석')}&university=alpha`);
    assert.deepEqual(alphaOnly.body.items.map((i) => i.university.slug), ['alpha']);
  });

  test('영문 2글자·한 글자 검색어도 처리한다', async () => {
    const ai = await t.api.get('/api/search?q=AI');
    assert.ok(ai.body.items.some((i) => i.title === '동아리 박람회'));
    const one = await t.api.get(`/api/search?q=${encodeURIComponent('식')}`);
    assert.ok(one.body.items.some((i) => i.title === '학생식당'));
  });

  test('작성자 전용·숨김 버전 내용은 검색 결과와 미리보기에 나오지 않는다', async () => {
    const doc = await t.createDoc(author, { title: '검색누출', markdown: '평범한 내용' });
    await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '비밀단어 존나 포함', attachmentIds: [] },
      author,
    );
    const secret = await t.api.get(`/api/search?q=${encodeURIComponent('비밀단어')}`, author);
    assert.equal(secret.body.items.length, 0);
    const normal = await t.api.get(`/api/search?q=${encodeURIComponent('평범한')}`);
    assert.equal(normal.body.items.length, 1);
    assert.ok(!normal.body.items[0].snippet.includes('비밀단어'));

    const r2 = await t.api.patch(
      `/api/documents/${doc.documentId}`,
      { baseRevisionId: doc.revisionId, expectedPublicRevisionId: doc.revisionId, markdown: '노출된 전화번호 01099998888', attachmentIds: [] },
      editor,
    );
    assert.equal((await t.api.get('/api/search?q=01099998888')).body.items.length, 1);
    await t.api.post('/api/admin/moderation-actions', { actionType: 'HIDE_REVISION', revisionId: r2.body.revisionId, reason: '개인정보' }, admin);
    assert.equal((await t.api.get('/api/search?q=01099998888')).body.items.length, 0);
    assert.equal((await t.api.get(`/api/search?q=${encodeURIComponent('평범한')}`)).body.items.length, 1);
  });

  test('검색은 페이지네이션을 적용한다', async () => {
    const res = await t.api.get(`/api/search?q=${encodeURIComponent('도서관')}&pageSize=1`);
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.hasNext, true);
    const empty = await t.api.get('/api/search?q=');
    assert.deepEqual(empty.body.items, []);
  });
});
