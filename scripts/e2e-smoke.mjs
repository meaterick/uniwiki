#!/usr/bin/env node
// 브라우저 종단 점검(Playwright). 개발 서버에서만 실행한다.
// 준비: DEV_LOGIN=true 로 띄운 서버 + `npm run seed` + `node server/scripts/dev-seed.js` 예시 데이터
// 실행: E2E_BASE_URL=http://localhost:3000 npm run test:e2e   (스크린샷: E2E_SHOTS=폴더)
// Playwright가 없으면: npm i -D playwright && npx playwright install chromium
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('playwright가 없습니다. npm i -D playwright && npx playwright install chromium');
  process.exit(1);
}

const BASE = process.env.E2E_BASE_URL || 'http://localhost:3000';
const SHOTS = process.env.E2E_SHOTS || '';
const stamp = Date.now().toString(36);
const doc = (title, suffix = '') => `/u/snu/w/${encodeURIComponent(title)}${suffix}`;
const results = [];

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function step(name, fn) {
  try {
    await fn();
    results.push(['ok', name]);
    console.log(`ok   ${name}`);
  } catch (error) {
    results.push(['FAIL', name, error.message]);
    console.log(`FAIL ${name}\n     ${error.message.split('\n')[0]}`);
  }
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
}

async function devLogin(browser, email, options = {}) {
  const context = await browser.newContext({ locale: 'ko-KR', ...options });
  const page = await context.newPage();
  page.on('pageerror', (error) => console.log(`     [page error] ${error.message}`));
  await page.goto(`${BASE}/login`);
  await page.fill('#dev-email', email);
  await page.click('text=개발용으로 로그인');
  return { context, page };
}

async function editAndSave(page, title, transform, summary) {
  await page.goto(`${BASE}${doc(title, '/edit')}`);
  const editor = page.locator('#editor-input');
  await editor.waitFor();
  const current = await editor.inputValue();
  await editor.fill(transform(current));
  if (summary) await page.fill('#summary', summary);
  await page.click('button:has-text("저장")');
}

const browser = await chromium.launch();
try {
  const anon = await (await browser.newContext({ locale: 'ko-KR' })).newPage();

  await step('비회원: 홈에서 대학 패치와 검색을 본다', async () => {
    await anon.goto(BASE);
    await anon.getByRole('link', { name: /서울대학교/ }).first().waitFor();
    await anon.fill('#home-q', '열람실');
    await anon.press('#home-q', 'Enter');
    await anon.waitForURL(/\/search/);
    await anon.getByRole('link', { name: '중앙도서관' }).waitFor();
    await shot(anon, 'search');
  });

  await step('비회원: 문서 본문·표·목차가 보이고 편집 버튼은 없다', async () => {
    await anon.goto(`${BASE}${doc('중앙도서관')}`);
    await anon.locator('.md table').waitFor();
    await anon.locator('.toc').waitFor();
    assert.equal(await anon.getByRole('link', { name: '편집' }).count(), 0);
  });

  const student = await devLogin(browser, 'student@example.com');
  await student.page.waitForURL((url) => !url.pathname.startsWith('/login'));

  await step('재학생: 문서를 고쳐 저장하면 새 버전이 공개된다', async () => {
    await editAndSave(student.page, '학생식당', (text) => `${text}\n\n## 메뉴 팁 ${stamp}\n금요일 특식이 인기입니다.`, 'e2e 편집');
    await student.page.waitForURL((url) => !url.pathname.endsWith('/edit'));
    await student.page.locator('.md').getByText(`메뉴 팁 ${stamp}`).waitFor();
  });

  await step('재학생: 욕설이 든 저장본은 작성자만 보고 공개본은 유지된다', async () => {
    await editAndSave(student.page, '학생식당', (text) => `${text}\n줄이 존나 길다`, null);
    await student.page.getByText('지금은 회원님만 볼 수 있어요').waitFor();
    await student.page.goto(`${BASE}${doc('학생식당')}`);
    await student.page.getByText('회원님만 볼 수 있어요').first().waitFor();
    await anon.goto(`${BASE}${doc('학생식당')}`);
    await anon.locator('.md').getByText(`메뉴 팁 ${stamp}`).waitFor();
    assert.equal(await anon.getByText('줄이 존나 길다').count(), 0);
  });

  const freshman = await devLogin(browser, 'freshman@example.com');
  await freshman.page.waitForURL((url) => !url.pathname.startsWith('/login'));

  await step('동시 편집: 늦게 저장한 쪽은 충돌 안내를 받고 입력이 보존된다', async () => {
    await student.page.goto(`${BASE}${doc('중앙도서관', '/edit')}`);
    await freshman.page.goto(`${BASE}${doc('중앙도서관', '/edit')}`);
    await student.page.locator('#editor-input').waitFor();
    await freshman.page.locator('#editor-input').waitFor();
    const a = await student.page.locator('#editor-input').inputValue();
    await student.page.locator('#editor-input').fill(`${a}\n학생 편집 ${stamp}`);
    await student.page.click('button:has-text("저장")');
    await student.page.waitForURL((url) => !url.pathname.endsWith('/edit'));
    const b = await freshman.page.locator('#editor-input').inputValue();
    const mine = `${b}\n새내기 편집 ${stamp}`;
    await freshman.page.locator('#editor-input').fill(mine);
    await freshman.page.click('button:has-text("저장")');
    await freshman.page.getByText('다른 사람이 문서를 먼저 고쳤습니다').waitFor();
    await shot(freshman.page, 'conflict');
    assert.equal(await freshman.page.locator('#editor-input').inputValue(), mine);
    await freshman.page.click('text=최신 공개본 기준으로 이어서 편집');
    await freshman.page.click('button:has-text("저장")');
    await freshman.page.waitForURL((url) => !url.pathname.endsWith('/edit'));
    await freshman.page.locator('.md').getByText(`새내기 편집 ${stamp}`).waitFor();
  });

  await step('이미지: 편집기에서 올리면 처리본 링크가 들어가고 문서에 보인다', async () => {
    await student.page.goto(`${BASE}${doc('신입생 체크리스트', '/edit')}`);
    await student.page.locator('#editor-input').waitFor();
    const chooser = student.page.waitForEvent('filechooser');
    await student.page.click('button:has-text("이미지")');
    await (await chooser).setFiles({ name: 'campus.png', mimeType: 'image/png', buffer: PNG });
    await student.page.waitForFunction(() => /\/api\/media\/\d+/.test(document.querySelector('#editor-input').value));
    await student.page.click('button:has-text("저장")');
    await student.page.waitForURL((url) => !url.pathname.endsWith('/edit'));
    const src = await student.page.locator('.md img').first().getAttribute('src');
    assert.match(src, /^\/api\/media\/\d+$/);
    const response = await anon.request.get(`${BASE}${src}`);
    assert.equal(response.status(), 200);
    assert.equal(response.headers()['content-type'], 'image/webp');
  });

  await step('신고: 인증 회원이 사유를 골라 신고한다', async () => {
    await freshman.page.goto(`${BASE}${doc('학생식당')}`);
    await freshman.page.click('button:has-text("신고")');
    await freshman.page.getByRole('radio', { name: '허위 정보' }).check();
    await freshman.page.fill('#report-description', 'e2e 신고 테스트');
    await freshman.page.click('button:has-text("신고하기")');
    await freshman.page.getByText(/신고를 접수했습니다|이미 이 버전을 신고/).waitFor();
  });

  const newbieEmail = `newbie-${stamp}@example.com`;
  const newbie = await devLogin(browser, newbieEmail);
  await step('가입: 가입 정보를 입력하고 학생 인증을 신청한다', async () => {
    await newbie.page.waitForURL(/\/signup/);
    await newbie.page.fill('#name', '최신입');
    await newbie.page.fill('#nickname', `신입${stamp.slice(-5)}`);
    await newbie.page.selectOption('#university', { label: '서울대학교' });
    for (const label of ['이용약관', '위 개인정보', '만 14세']) {
      await newbie.page.locator('label.checkbox', { hasText: label }).locator('input').check();
    }
    await newbie.page.click('button:has-text("가입하기")');
    await newbie.page.waitForURL(/\/account\/verify/);
    await newbie.page.setInputFiles('#v-file', { name: 'cert.png', mimeType: 'image/png', buffer: PNG });
    await newbie.page.locator('label.checkbox', { hasText: '증빙을 처리하는 데 동의' }).locator('input').check();
    await newbie.page.click('button:has-text("인증 신청하기")');
    await newbie.page.waitForURL(/\/account$/);
    await newbie.page.getByText('심사 대기').first().waitFor();
  });

  const admin = await devLogin(browser, 'admin@example.com');
  await admin.page.waitForURL((url) => !url.pathname.startsWith('/login'));
  await step('운영자: 증빙을 보고 승인하면 원본이 삭제되고 편집 권한이 생긴다', async () => {
    await admin.page.goto(`${BASE}/admin/verifications`);
    await admin.page.getByRole('link', { name: /최신입/ }).first().click();
    await admin.page.locator('.evidence-frame img').waitFor();
    await shot(admin.page, 'admin-verification');
    await admin.page.locator('label.checkbox', { hasText: '이름이 일치' }).locator('input').check();
    await admin.page.locator('label.checkbox', { hasText: '대학이 일치' }).locator('input').check();
    await admin.page.click('button:has-text("승인하고 증빙 삭제")');
    await admin.page.getByText(/승인했습니다\. 증빙 원본 삭제 완료/).waitFor();
    await newbie.page.goto(`${BASE}${doc('중앙도서관')}`);
    await newbie.page.getByRole('link', { name: '편집' }).waitFor();
  });

  await step('운영자: 신고 검토 목록과 상세 화면이 열린다', async () => {
    await admin.page.goto(`${BASE}/admin/reviews`);
    await admin.page.getByRole('heading', { name: '신고 검토' }).waitFor();
  });

  await step('모바일: 문서와 편집 화면이 좁은 폭에서 가로 스크롤 없이 보인다', async () => {
    const mobile = await devLogin(browser, 'student@example.com', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mobile.page.waitForURL((url) => !url.pathname.startsWith('/login'));
    for (const [url, name] of [
      ['/', 'mobile-home'],
      [doc('중앙도서관'), 'mobile-document'],
      [doc('중앙도서관', '/edit'), 'mobile-editor'],
    ]) {
      await mobile.page.goto(`${BASE}${url}`);
      await mobile.page.waitForLoadState('networkidle');
      const overflow = await mobile.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${url} 가로 넘침 ${overflow}px`);
      await shot(mobile.page, name);
    }
    await mobile.context.close();
  });
} finally {
  await browser.close();
}

const failed = results.filter(([status]) => status === 'FAIL');
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
