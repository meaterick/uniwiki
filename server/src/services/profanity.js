// 서버 욕설 필터(M-01). 탐지되면 저장은 하되 작성자 전용 버전으로 둔다.
import fs from 'node:fs';

const ZERO_WIDTH = /[​-‍⁠﻿­]/g;
const LETTER = /\p{L}/u;
const SPACE = /\s/u;
const LATIN_ONLY = /^[a-z]+$/;

function normalizeLine(line) {
  return line.normalize('NFKC').toLowerCase().replace(ZERO_WIDTH, '');
}

/**
 * 글자 사이에 끼운 숫자·기호를 지운 문자열과, 지운 문자열의 각 위치가 원래 문자열의 어디였는지 돌려준다.
 * 공백은 지우지 않는다('3시 발표' 같은 오탐 방지).
 */
function squeeze(line) {
  const points = [];
  for (let index = 0; index < line.length; ) {
    const char = String.fromCodePoint(line.codePointAt(index));
    const kind = LETTER.test(char) ? 'L' : SPACE.test(char) ? 'S' : 'O';
    points.push({ char, index, kind });
    index += char.length;
  }
  let text = '';
  const map = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if (point.kind === 'O') {
      let j = i;
      while (j < points.length && points[j].kind === 'O') j++;
      const before = points[i - 1]?.kind === 'L';
      const after = points[j]?.kind === 'L';
      if (before && after) {
        i = j - 1;
        continue;
      }
    }
    for (let k = 0; k < point.char.length; k++) map.push(point.index + k);
    text += point.char;
  }
  map.push(line.length);
  return { text, map };
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseList(text) {
  const terms = [];
  const exceptions = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const isException = line.startsWith('!');
    const body = isException ? line.slice(1) : line;
    let regex;
    if (body.startsWith('re:')) {
      regex = new RegExp(body.slice(3), 'giu');
    } else {
      const term = squeeze(normalizeLine(body)).text;
      if (!term) continue;
      regex = LATIN_ONLY.test(term)
        ? new RegExp(`(?<![a-z])${escapeRegExp(term)}(?![a-z])`, 'giu')
        : new RegExp(escapeRegExp(term), 'giu');
    }
    (isException ? exceptions : terms).push({ source: body, regex });
  }
  return { terms, exceptions };
}

function spans(regex, text) {
  const found = [];
  regex.lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    found.push([match.index, match.index + match[0].length, match[0]]);
    if (match[0].length === 0) regex.lastIndex++;
  }
  return found;
}

const within = (start, end, ranges) => ranges.some(([s, e]) => s <= start && end <= e);

export function createProfanityFilter(listText) {
  const { terms, exceptions } = parseList(listText);

  /** @returns {{ line: number, term: string }[]} 탐지 목록(없으면 빈 배열) */
  function check(text) {
    const matches = [];
    String(text ?? '')
      .split('\n')
      .forEach((rawLine, lineIndex) => {
        const line = normalizeLine(rawLine);
        if (!line.trim()) return;
        const squeezed = squeeze(line);
        const allowedOriginal = exceptions.flatMap((exception) => spans(exception.regex, line));
        const allowedSqueezed = exceptions.flatMap((exception) => spans(exception.regex, squeezed.text));
        for (const term of terms) {
          for (const [start, end, matched] of spans(term.regex, squeezed.text)) {
            const originalStart = squeezed.map[start];
            const originalEnd = squeezed.map[end - 1] + 1;
            if (within(start, end, allowedSqueezed) || within(originalStart, originalEnd, allowedOriginal)) {
              continue;
            }
            matches.push({ line: lineIndex + 1, term: matched });
          }
        }
      });
    return matches;
  }

  return {
    check,
    isClean: (text) => check(text).length === 0,
    size: terms.length,
  };
}

export function loadProfanityFilter(filePath) {
  return createProfanityFilter(fs.readFileSync(filePath, 'utf8'));
}
