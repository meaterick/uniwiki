import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';
import {
  renderMarkdown,
  extractMediaIds,
  extractText,
  summarize,
  sanitizeRenderedHtml,
} from '../src/index.js';

const html = (md, opts) => renderMarkdown(md, opts).html;

test('원문 HTML은 이스케이프된다', () => {
  const out = html('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
  assert.ok(!out.includes('<script'));
  assert.ok(!out.includes('<img src=x'));
  assert.ok(out.includes('&lt;script&gt;'));
});

test('위험한 링크 스킴은 링크가 되지 않는다', () => {
  for (const href of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'jav&#x61;script:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'vbscript:msgbox',
    '//evil.example/x',
    '/\\evil.example/x',
  ]) {
    const out = html(`[클릭](${href})`);
    assert.ok(!/<a /.test(out), `${href} → ${out}`);
  }
});

test('외부 링크는 새 창과 nofollow ugc를 붙인다', () => {
  const out = html('[학교](https://www.example.ac.kr)');
  assert.match(out, /href="https:\/\/www\.example\.ac\.kr"/);
  assert.match(out, /target="_blank"/);
  assert.match(out, /rel="nofollow ugc noopener noreferrer"/);
});

test('처리본 이미지만 img로 렌더링하고 외부 이미지는 링크로 바꾼다', () => {
  const out = html('![도서관](/api/media/12)\n\n![외부](https://evil.example/a.png)');
  assert.match(out, /<img src="\/api\/media\/12" alt="도서관"/);
  assert.ok(!out.includes('<img src="https://evil.example'));
  assert.match(out, /<a href="https:\/\/evil\.example\/a\.png"[^>]*>외부<\/a>/);
});

test('extractMediaIds는 실제로 표시되는 처리본 이미지 ID만 모은다', () => {
  const md = [
    '![a](/api/media/3)',
    '![b](/api/media/1 "제목")',
    '![c](/api/media/3)',
    '[링크일 뿐](/api/media/9)',
    '`![코드](/api/media/7)`',
    '```\n![펜스](/api/media/8)\n```',
    '![d](/api/media/5?x=1)',
    '[![링크 안 이미지](/api/media/4)](https://example.com)',
  ].join('\n\n');
  assert.deepEqual(extractMediaIds(md), [1, 3, 4]);
});

test('YouTube 주소만 있는 문단은 nocookie 임베드가 된다', () => {
  const out = html('소개 영상\n\nhttps://youtu.be/dQw4w9WgXcQ?t=1m5s\n\n끝');
  assert.match(out, /<div class="video-embed"><iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?start=65"/);
  const inline = html('문장 안의 https://www.youtube.com/watch?v=dQw4w9WgXcQ 링크');
  assert.ok(!inline.includes('<iframe'));
  assert.match(inline, /<a href="https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ"/);
});

test('허용하지 않은 영상 서비스는 일반 링크로 남는다', () => {
  const out = html('https://vimeo.com/123456');
  assert.ok(!out.includes('<iframe'));
  assert.match(out, /<a href="https:\/\/vimeo\.com\/123456"/);
});

test('위키 링크는 같은 대학 문서 경로가 된다', () => {
  const out = html('[[중앙 도서관]]과 [[학생식당|학식]]', { universitySlug: 'snu' });
  assert.match(out, /<a href="\/u\/snu\/w\/%EC%A4%91%EC%95%99%20%EB%8F%84%EC%84%9C%EA%B4%80" class="wikilink">중앙 도서관<\/a>/);
  assert.match(out, /class="wikilink">학식<\/a>/);
  // 제목 규칙에 어긋나면 링크가 아니다
  assert.ok(!html('[[a/b]]', { universitySlug: 'snu' }).includes('wikilink'));
});

test('제목에 id가 붙고 목차 정보를 돌려준다', () => {
  const { html: out, headings } = renderMarkdown('# 소개\n## 이용 시간\n## 이용 시간');
  assert.match(out, /<h1 id="h-소개">/);
  assert.deepEqual(headings.map((h) => h.id), ['h-소개', 'h-이용-시간', 'h-이용-시간-1']);
});

test('표 정렬은 style 대신 클래스로 렌더링한다', () => {
  const out = html('| 이름 | 값 |\n| :-: | --: |\n| a | 1 |');
  assert.ok(!out.includes('style='));
  assert.match(out, /<th class="align-center">/);
  assert.match(out, /<div class="table-wrap"><table>/);
});

test('extractText는 링크 주소와 영상 주소를 빼고 본문만 남긴다', () => {
  const text = extractText('# 도서관\n운영 시간은 **9시**부터.\n\nhttps://youtu.be/dQw4w9WgXcQ\n\n[홈](https://lib.example.ac.kr) 참고 https://x.example');
  assert.equal(text, '도서관\n운영 시간은 9시부터.\n홈 참고');
  assert.equal(summarize('가'.repeat(200), 10), `${'가'.repeat(10)}…`);
});

test('브라우저 정화 단계는 허용 목록 밖의 iframe·이미지를 제거한다', () => {
  const { window } = new JSDOM('');
  const DOMPurify = createDOMPurify(window);
  const dirty =
    '<p><iframe src="https://evil.example/embed"></iframe>' +
    '<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe>' +
    '<img src="https://evil.example/x.png" onerror="alert(1)"><img src="/api/media/2">' +
    '<a href="https://a.example" target="_blank">a</a><span style="color:red" data-x="1">s</span></p>';
  const clean = sanitizeRenderedHtml(DOMPurify, dirty);
  assert.ok(!clean.includes('evil.example'));
  assert.ok(clean.includes('youtube-nocookie.com/embed/dQw4w9WgXcQ'));
  assert.ok(!clean.includes('onerror'));
  assert.ok(clean.includes('<img src="/api/media/2">'));
  assert.ok(clean.includes('rel="nofollow ugc noopener noreferrer"'));
  assert.ok(!clean.includes('style='));
  assert.ok(!clean.includes('data-x'));
  // 렌더링 결과는 정화 후에도 그대로 유지된다
  const rendered = html('# 제목\n\n![a](/api/media/1)\n\nhttps://youtu.be/dQw4w9WgXcQ\n\n| a |\n| :-: |\n| b |');
  const again = sanitizeRenderedHtml(DOMPurify, rendered);
  assert.ok(again.includes('<img src="/api/media/1"'));
  assert.ok(again.includes('<iframe'));
  assert.ok(again.includes('class="align-center"'));
});

test('할 일 목록: [ ]·[x]로 시작하는 항목은 읽기 전용 체크 상자가 된다', () => {
  const out = html('- [ ] 할 일\n- [x] 한 일\n- 그냥 항목\n\n1. [X] 번호 할 일\n\n- \\[ \\] 글자 그대로\n\n[ ] 문단은 아님');
  assert.match(out, /<ul class="contains-task-list">\s*<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled>할 일<\/li>/);
  assert.match(out, /<input type="checkbox" class="task-list-item-checkbox" disabled checked>한 일/);
  assert.match(out, /<li>그냥 항목<\/li>/);
  assert.match(out, /<ol class="contains-task-list">/);
  assert.match(out, /<li>\[ \] 글자 그대로<\/li>/);
  assert.match(out, /<p>\[ \] 문단은 아님<\/p>/);
  assert.equal(extractText('- [ ] 할 일\n- [x] 한 일'), '할 일\n한 일');
});

test('정화 단계는 할 일 체크 상자만 남기고 다른 입력 요소는 지운다', () => {
  const { window } = new JSDOM('');
  const DOMPurify = createDOMPurify(window);
  const clean = sanitizeRenderedHtml(
    DOMPurify,
    '<ul><li><input type="checkbox" checked onclick="alert(1)" name="x">a</li><li><input type="text" value="x"><input type="image" src="https://evil.example/x.png"></li></ul>',
  );
  assert.match(clean, /<input type="checkbox" checked="" disabled="">/);
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('type="text"'));
  assert.ok(!clean.includes('evil.example'));
  const rendered = sanitizeRenderedHtml(DOMPurify, html('- [x] 끝냄'));
  assert.match(rendered, /<li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled="" checked="">끝냄<\/li>/);
});
