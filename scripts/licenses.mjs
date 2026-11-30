#!/usr/bin/env node
// 배포에 포함되는(개발용 제외) 오픈소스의 라이선스 목록과 고지문을 만든다.
//   - web/src/generated/licenses.json : 사이트의 '오픈소스 라이선스' 화면
//   - THIRD_PARTY_LICENSES.md         : 전체 고지문(라이선스 원문 포함)
// 의존성을 바꾸면 `npm run licenses`로 다시 만들고 커밋한다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const raw = execFileSync('npm', ['query', '.prod'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const nodes = JSON.parse(raw);

const packages = new Map();
for (const node of nodes) {
  if (!node.name || !node.version || node.name.startsWith('@uniwiki/') || node.private) continue;
  const key = `${node.name}@${node.version}`;
  if (packages.has(key)) continue;
  const dir = path.join(root, node.location);
  const license = typeof node.license === 'string' ? node.license : node.license?.type ?? 'UNKNOWN';
  const homepage = typeof node.homepage === 'string' ? node.homepage : null;
  let text = null;
  try {
    const file = fs.readdirSync(dir).find((name) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(name));
    if (file) text = fs.readFileSync(path.join(dir, file), 'utf8').trim();
  } catch {
    text = null;
  }
  packages.set(key, { name: node.name, version: node.version, license, homepage, text });
}

const list = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name));
const generatedDir = path.join(root, 'web', 'src', 'generated');
fs.mkdirSync(generatedDir, { recursive: true });
fs.writeFileSync(
  path.join(generatedDir, 'licenses.json'),
  `${JSON.stringify(list.map(({ name, version, license, homepage }) => ({ name, version, license, homepage })), null, 2)}\n`,
);

const lines = [
  '# Third-party licenses',
  '',
  'UniWiki 배포본에 포함되는 오픈소스 소프트웨어와 글꼴의 라이선스 고지입니다. `npm run licenses`로 생성합니다.',
  '',
  '- 글꼴(IBM Plex Sans KR, Hahmlet, Graduate)은 SIL Open Font License 1.1을 따릅니다.',
  '- 이미지 처리 라이브러리 sharp는 libvips(LGPL-3.0-or-later)를 동적 라이브러리로 포함합니다. 해당 라이브러리는 교체할 수 있으며 소스는 https://github.com/libvips/libvips 에서 받을 수 있습니다.',
  '- 서버 CPU 종류(x64·arm64)에 따라 sharp가 내려받는 libvips 패키지 이름이 다를 수 있습니다.',
  '',
  '| 패키지 | 버전 | 라이선스 |',
  '| --- | --- | --- |',
  ...list.map((p) => `| ${p.name} | ${p.version} | ${p.license} |`),
  '',
];
for (const p of list) {
  lines.push(`## ${p.name}@${p.version}`, '', `License: ${p.license}`, '');
  if (p.text) lines.push('```text', p.text.replace(/```/g, "'''"), '```', '');
}
fs.writeFileSync(path.join(root, 'THIRD_PARTY_LICENSES.md'), `${lines.join('\n')}\n`);
console.log(`${list.length}개 패키지 라이선스를 기록했습니다.`);
