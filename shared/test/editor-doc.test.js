import test from 'node:test';
import assert from 'node:assert/strict';
import { docToMarkdown, markdownToDoc } from '../src/editor-doc.js';
import { renderMarkdown } from '../src/markdown.js';
import { PROFESSOR_TEMPLATE } from '../src/templates.js';

const render = (markdown) => renderMarkdown(markdown, { universitySlug: 'snu' }).html;
const fresh = (markdown) => docToMarkdown(markdownToDoc(markdown).doc);
const roundTrip = (markdown) => {
  const { doc, sourceMap } = markdownToDoc(markdown);
  return docToMarkdown(doc, sourceMap);
};
const p = (...content) => ({ type: 'paragraph', content });
const t = (text, ...marks) => (marks.length ? { type: 'text', text, marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : { type: 'text', text });
const link = (href) => ({ type: 'link', attrs: { href } });
const doc = (...content) => ({ type: 'doc', content });
// 렌더링 결과의 글자만(태그 제거·엔티티 복원)
const visibleText = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim();

const CORPUS = [
  PROFESSOR_TEMPLATE,
  '# 중앙도서관\n\n시험 기간에는 **24시간** 열어요.\n자리는 *선착순*입니다.\n\n## 이용 시간\n\n| 구분 | 평일 | 주말 |\n| :--- | :---: | ---: |\n| 열람실 | 07:00~23:00 | 09:00~18:00 |\n| 자료실 | 09:00~21:00 | `휴관` |\n',
  '제목\n===\n\n부제\n---\n\n본문 _기울임_ __굵게__ ~~취소~~ `코드` ``a`b``\n',
  '- 하나\n- 둘\n  - 둘-하나\n  - 둘-둘\n- 셋\n\n1. 첫째\n2. 둘째\n\n3) 셋째부터\n4) 넷째\n',
  '- 느슨한\n\n- 목록\n\n  둘째 문단\n',
  '* 별표 목록\n* 둘\n\n- 하이픈 목록\n',
  '> 인용문\n> 둘째 줄\n>\n> > 안쪽 인용\n>\n> - 인용 속 목록\n',
  '```js\nconst a = `b`;\n```\n\n~~~\n물결 울타리\n~~~\n\n    들여쓴 코드\n',
  '---\n\n***\n\n___\n',
  '[링크](https://example.com "제목") <https://example.com> https://example.com/경로 foo@bar.com\n',
  '[참조 링크][ref]\n\n[ref]: https://example.com/ref\n',
  '![사진](/api/media/12 "설명") ![외부](https://example.com/a.png) ![영상](https://youtu.be/dQw4w9WgXcQ)\n',
  '[[중앙도서관]]과 [[학생식당|학식]]을 보세요.\n',
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s\n\n<https://youtu.be/dQw4w9WgXcQ>\n',
  '&copy; &amp; \\*별표\\* \\_밑줄\\_ \\[대괄호\\] <b>태그</b> 1~3학년 a | b\n',
  '**"인용"**입니다 이건**(중요)**합니다\n',
  '줄바꿈\\\n역슬래시  \n공백 두 칸\n',
  '1\\. 목록 아님\n\\# 제목 아님\n\\- 항목 아님\n',
  '## 빈 줄 많은 문서\n\n\n\n문단\n\n\n',
  '- [[문서]] 안의 **굵은 [링크](https://a.com)** 와 `코드`\n- ![](/api/media/3)\n',
  '| a |\n| --- |\n| `x\\|y` |\n| p\\|q |\n',
  '- [ ] 할 일\n- [x] 한 일 **굵게**\n  - [ ] 안쪽 할 일\n\n* [ ] 섞인 목록\n* 그냥 항목\n\n1. [x] 번호 할 일\n2. [ ] 둘\n',
];

test('손대지 않은 문서는 바이트까지 그대로 돌아온다', () => {
  for (const markdown of CORPUS) {
    assert.equal(roundTrip(markdown), markdown, JSON.stringify(markdown));
  }
});

test('새로 쓴 Markdown도 원문과 똑같이 렌더링된다', () => {
  for (const markdown of CORPUS) {
    const out = fresh(markdown);
    assert.equal(render(out), render(markdown), `${JSON.stringify(markdown)}\n→ ${JSON.stringify(out)}`);
    // 다시 읽어 다시 써도 같은 결과(안정)
    assert.equal(fresh(out), out, JSON.stringify(out));
  }
});

test('한 블록만 고치면 그 블록만 바뀐다', () => {
  const original = '# 제목\n\n* 별표 목록\n* 둘\n\n첫 문단 __밑줄 굵게__\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n둘째 문단\n';
  const { doc: edited, sourceMap } = markdownToDoc(original);
  edited.content[4] = p(t('고친 둘째 문단'));
  const out = docToMarkdown(edited, sourceMap);
  assert.equal(out, '# 제목\n\n* 별표 목록\n* 둘\n\n첫 문단 __밑줄 굵게__\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n고친 둘째 문단\n');

  // 블록 추가·삭제도 나머지 원문은 유지
  const { doc: d2, sourceMap: m2 } = markdownToDoc(original);
  d2.content.splice(1, 1);
  d2.content.push(p(t('새 문단')));
  assert.equal(docToMarkdown(d2, m2), '# 제목\n\n첫 문단 __밑줄 굵게__\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n둘째 문단\n\n새 문단\n');
});

test('원문이 줄바꿈 없이 끝나면 고친 뒤에도 그대로 따른다', () => {
  const { doc: d, sourceMap } = markdownToDoc('첫 줄\n\n마지막 줄');
  d.content.push(p(t('새 문단')));
  assert.equal(docToMarkdown(d, sourceMap), '첫 줄\n\n마지막 줄\n\n새 문단');
});

test('같은 기호의 목록이 붙게 되면 기호를 바꿔 합쳐지지 않게 한다', () => {
  const original = '- 가\n\n문단\n\n- 나\n';
  const { doc: d, sourceMap } = markdownToDoc(original);
  d.content.splice(1, 1);
  const out = docToMarkdown(d, sourceMap);
  assert.match(render(out), /<ul>\s*<li>가<\/li>\s*<\/ul>\s*<ul>\s*<li>나<\/li>\s*<\/ul>/);

  const fromEditor = doc(
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a'))] }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('b'))] }] },
  );
  assert.equal((render(docToMarkdown(fromEditor)).match(/<ul>/g) ?? []).length, 2);
});

test('한국어 문장의 강조는 기호가 글자로 남지 않게 쓴다', () => {
  const cases = [
    [p(t('이건'), t('(중요)', 'bold'), t('합니다')), /이건\(<strong>중요<\/strong>\)합니다/],
    [p(t('"인용"', 'bold'), t('입니다')), /<strong>(&quot;)?인용(&quot;)?<\/strong>(&quot;)?입니다/],
    [p(t('굵게', 'bold'), t('입니다')), /<strong>굵게<\/strong>입니다/],
    [p(t('기울임', 'italic'), t('과 '), t('취소', 'strike'), t('입니다')), /<em>기울임<\/em>과 <s>취소<\/s>입니다/],
    [p(t('보세요 ', 'bold'), t('링크', 'bold', link('https://a.com')), t('입니다')), /<strong>보세요<\/strong> <a [^>]+><strong>링크<\/strong><\/a>입니다/],
    [p(t('코드', 'bold', 'code'), t('입니다')), /<code>코드<\/code>입니다/],
    [p(t(' 앞뒤 공백 ', 'bold'), t('끝')), /<strong>앞뒤 공백<\/strong> 끝/],
  ];
  for (const [paragraph, expected] of cases) {
    const html = render(docToMarkdown(doc(paragraph)));
    assert.match(html, expected, html);
    assert.doesNotMatch(html, /\*|~~/, html);
  }
});

test('특수 문자는 글자 그대로 보이게 escape한다', () => {
  const text = '*별* _밑_ `틱` [괄호] [[위키]] <https://a.com> &amp; # 1. - > | ~~물결~~ \\ <책 제목>';
  const lines = ['# 제목 아님', '1. 목록 아님', '- 항목 아님', '> 인용 아님', '| a | b |', ':-- | --:', '===', '    들여쓰기', '```', '<b>굵게</b>'];
  const paragraph = p(t(text), { type: 'hardBreak' }, ...lines.flatMap((line) => [t(line), { type: 'hardBreak' }]));
  const out = docToMarkdown(doc(paragraph));
  const html = render(out);
  assert.match(html, /^<p>/);
  assert.equal((html.match(/<p>/g) ?? []).length, 1, html);
  assert.equal(visibleText(html).replace(/\n/g, ''), [text, ...lines.map((line) => line.trim())].join(''));
});

test('줄바꿈: 연속 줄바꿈과 문단 첫 줄바꿈도 보존한다', () => {
  const out = docToMarkdown(doc(p({ type: 'hardBreak' }, t('a'), { type: 'hardBreak' }, { type: 'hardBreak' }, t('b'))));
  assert.equal(render(out), '<p><br>\na<br>\n<br>\nb</p>\n');
});

test('편집기 문서 구조: 문서 링크·이미지·영상·표 정렬·목록 속성', () => {
  const { doc: d } = markdownToDoc(
    '[[학생식당|학식]] ![사진](/api/media/7 "설명")\n\nhttps://youtu.be/dQw4w9WgXcQ?t=5\n\n| a | b |\n| :-: | --: |\n| 1 | 2 |\n\n3. 셋\n4. 넷\n\n[한글 주소](https://ko.wikipedia.org/wiki/%EC%84%9C%EC%9A%B8)\n',
  );
  const [para, video, table, list, linked] = d.content;
  assert.deepEqual(para.content[0], { type: 'wikiLink', attrs: { title: '학생식당', label: '학식' } });
  assert.deepEqual(para.content[2], { type: 'image', attrs: { src: '/api/media/7', alt: '사진', title: '설명' } });
  assert.deepEqual(video, { type: 'videoEmbed', attrs: { url: 'https://youtu.be/dQw4w9WgXcQ?t=5' } });
  assert.equal(table.content[0].content[0].attrs.align, 'center');
  assert.equal(table.content[1].content[1].attrs.align, 'right');
  assert.deepEqual(table.content[1].content[0].content, [p(t('1'))]);
  assert.deepEqual(list.attrs, { start: 3, tight: true, marker: '.' });
  // 한글 주소는 읽을 수 있는 형태로 편집기에 들어간다
  assert.equal(linked.content[0].marks[0].attrs.href, 'https://ko.wikipedia.org/wiki/서울');
});

test('한글 링크 주소는 Markdown에도 한글로 남고, 렌더링 결과는 같다', () => {
  const out = docToMarkdown(doc(p(t('위키', link('https://ko.wikipedia.org/wiki/서울 대학교')))));
  assert.equal(out, '[위키](https://ko.wikipedia.org/wiki/서울%20대학교)\n');
  assert.match(render(out), /href="https:\/\/ko\.wikipedia\.org\/wiki\/%EC%84%9C%EC%9A%B8%20%EB%8C%80%ED%95%99%EA%B5%90"/);
  // 글자와 주소가 같으면 주소만 쓴다(뒤에 글자가 붙으면 <주소>)
  assert.equal(docToMarkdown(doc(p(t('https://a.com/한글', link('https://a.com/한글')), t(' 끝')))), 'https://a.com/한글 끝\n');
  assert.equal(docToMarkdown(doc(p(t('https://a.com', link('https://a.com')), t('입니다')))), '<https://a.com>입니다\n');
  // 허용하지 않는 주소는 링크로 남기지 않는다
  assert.equal(docToMarkdown(doc(p(t('위험', link('javascript:alert(1)'))))), '위험\n');
});

test('표: 칸 안의 | 와 줄바꿈, 빈 칸, 합친 칸', () => {
  const cell = (type, content, attrs = {}) => ({ type, attrs, content: [p(...content)] });
  const table = {
    type: 'table',
    content: [
      { type: 'tableRow', content: [cell('tableHeader', [t('a|b')], { align: 'center' }), cell('tableHeader', [t('c')])] },
      { type: 'tableRow', content: [cell('tableCell', [t('x|y', 'code')]), cell('tableCell', [t('줄'), { type: 'hardBreak' }, t('바꿈')])] },
      { type: 'tableRow', content: [cell('tableCell', [t('합친 칸')], { colspan: 2 })] },
      { type: 'tableRow', content: [cell('tableCell', [])] },
    ],
  };
  const out = docToMarkdown(doc(table));
  const html = render(out);
  assert.match(html, /<th class="align-center">a\|b<\/th>/);
  assert.match(html, /<td class="align-center"><code>x\|y<\/code><\/td>/);
  assert.match(html, /<td>줄 바꿈<\/td>/);
  assert.equal((html.match(/<tr>/g) ?? []).length, 4);
});

test('목록 안의 문단·코드·구분선, 목록 번호', () => {
  const item = (...content) => ({ type: 'listItem', content });
  const list = {
    type: 'orderedList',
    attrs: { start: 5 },
    content: [
      item(p(t('다섯')), { type: 'codeBlock', attrs: { language: 'sh' }, content: [t('npm test')] }),
      item(p(t('여섯')), { type: 'horizontalRule' }),
      item(p(t('일곱')), p(t('둘째 문단'))),
    ],
  };
  const out = docToMarkdown(doc(list));
  const html = render(out);
  assert.match(html, /<ol start="5">/);
  assert.match(html, /<code class="language-sh">npm test\n<\/code>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<p>둘째 문단<\/p>/);
  assert.equal(fresh(out), out);
});

// 임의의 inline 내용을 만들어 써 보고, 글자가 절대 바뀌지 않는지 확인한다.
test('무작위 문단: 서식이 어떻든 보이는 글자는 그대로다', () => {
  let seed = 20261201;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const pick = (items) => items[Math.floor(random() * items.length)];
  const alphabet = [...'가나다라 abc 123 *_`~[]()<>!#&|\\"\'.,:;-+=@/', ' ', ' ', '한', '글', '.', '"', '(', ')'];
  const markSets = [[], [], ['bold'], ['italic'], ['strike'], ['bold', 'italic'], ['code'], ['bold', 'code']];
  for (let round = 0; round < 1500; round++) {
    const content = [];
    const pieces = 1 + Math.floor(random() * 6);
    for (let i = 0; i < pieces; i++) {
      let text = '';
      const length = 1 + Math.floor(random() * 6);
      for (let j = 0; j < length; j++) text += pick(alphabet);
      const marks = [...pick(markSets)];
      if (random() < 0.15) marks.push(link('https://example.com/a'));
      content.push(t(text, ...marks));
    }
    const paragraph = p(...content);
    const out = docToMarkdown(doc(paragraph));
    const html = render(out);
    const expected = content
      .map((node) => node.text)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    const actual = visibleText(html).replace(/\s+/g, ' ').trim();
    assert.equal(actual, expected, `${JSON.stringify(paragraph)}\n→ ${JSON.stringify(out)}\n→ ${html}`);
    assert.equal((html.match(/<p>/g) ?? []).length <= 1, true, out);
  }
});

test('할 일 목록: 편집기의 체크 상자로 열리고 [ ]·[x]로 저장된다', () => {
  const { doc: d } = markdownToDoc('- [ ] 할 일\n- [x] 한 일\n');
  assert.deepEqual(d.content[0].type, 'taskList');
  assert.deepEqual(d.content[0].content.map((item) => item.attrs.checked), [false, true]);
  const fromEditor = doc({
    type: 'taskList',
    content: [
      { type: 'taskItem', attrs: { checked: true }, content: [p(t('장보기'))] },
      { type: 'taskItem', attrs: { checked: false }, content: [p()] },
    ],
  });
  assert.equal(docToMarkdown(fromEditor), '- [x] 장보기\n- [ ]\n');
  // 일반 목록 글자가 [ ]로 시작하면 할 일이 되지 않게 escape한다
  const plain = doc({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('[ ] 글자 그대로'))] }] });
  assert.equal(render(docToMarkdown(plain)), '<ul>\n<li>[ ] 글자 그대로</li>\n</ul>\n');
});
