// 문서 편집기(워드·구글 문서처럼 서식을 바로 보며 쓰는 편집기)와 UniWiki Markdown 사이의 변환.
//
// - Markdown → 편집기 문서(ProseMirror/TipTap JSON): 문서 보기와 같은 markdown-it 규칙으로 읽는다(W-02).
// - 편집기 문서 → Markdown: 손대지 않은 블록은 원문을 그대로 두고 바뀐 블록만 새로 쓴다.
//   그래서 편집기로 한 문단만 고쳐도 이력 비교에는 그 문단만 바뀐 것으로 보인다.
// - 새로 쓴 문단은 다시 읽어 서식이 그대로인지 확인하고, 다르면 서식을 덜어 낸 안전한 형태로 쓴다.
//   (예: 한국어 문장의 **"인용"**입니다 처럼 강조 기호가 글자로 보이게 되는 경우)
//
// 저장 형식은 계속 Markdown이므로 이력·비교·검색·욕설 필터·첨부 추출은 그대로 동작한다.
import {
  MEDIA_SRC_PATTERN,
  isAllowedLink,
  normalizeLinkHref,
  parseInlineTokens,
  parseMarkdownTokens,
  readableLinkHref,
  wholeTextAutolink,
} from './markdown.js';
import { parseVideoUrl } from './video.js';
import { normalizeTitle, validateTitle } from './title.js';

const EMPHASIS = ['bold', 'italic', 'strike'];
const DELIMITERS = { bold: '**', italic: '*', strike: '~~' };
const MARK_ORDER = ['link', 'bold', 'italic', 'strike', 'code'];
const BULLET_MARKERS = ['-', '*', '+'];
const ORDERED_MARKERS = ['.', ')'];

// ===========================================================================
// Markdown → 편집기 문서
// ===========================================================================

/**
 * Markdown을 편집기 문서로 바꾼다.
 * @returns {{ doc: object, sourceMap: { lines: string[], blocks: { key: string, start: number, end: number }[] } }}
 *   sourceMap은 docToMarkdown에 넘겨 손대지 않은 블록의 원문을 보존하는 데 쓴다.
 */
export function markdownToDoc(markdown) {
  const source = normalizeSource(markdown);
  const tokens = parseMarkdownTokens(source, { keepWikilinks: true });
  const doc = { type: 'doc', content: [] };
  const stack = [doc];
  const topLevel = [];

  const parent = () => stack[stack.length - 1];
  const append = (node, token) => {
    const target = parent();
    (target.content ??= []).push(node);
    if (target === doc) topLevel.push({ node, map: token.map, token });
    return node;
  };
  const open = (node, token) => stack.push(append(node, token));
  const close = () => finishNode(stack.pop());

  for (const token of tokens) {
    switch (token.type) {
      case 'paragraph_open': {
        const item = parent();
        // 목록이 촘촘한지(항목 사이 빈 줄 없음)는 markdown-it이 문단을 숨겨 표시한다.
        if (item.type === 'listItem') {
          const list = stack[stack.length - 2];
          if (list?.attrs) list.attrs.tight = Boolean(token.hidden);
        }
        open({ type: 'paragraph' }, token);
        break;
      }
      case 'heading_open':
        open({ type: 'heading', attrs: { level: Number(token.tag.slice(1)) || 1 } }, token);
        break;
      case 'blockquote_open':
        open({ type: 'blockquote' }, token);
        break;
      case 'bullet_list_open':
        open({ type: 'bulletList', attrs: { tight: true, marker: token.markup || '-' } }, token);
        break;
      case 'ordered_list_open':
        open(
          { type: 'orderedList', attrs: { start: Number(token.attrGet('start') ?? 1), tight: true, marker: token.markup || '.' } },
          token,
        );
        break;
      case 'list_item_open':
        // 할 일 항목([ ]·[x])은 표시를 남겨 두었다가 목록을 닫을 때 할 일 목록으로 바꾼다.
        open(token.meta?.task ? { type: 'listItem', attrs: { task: token.meta.task } } : { type: 'listItem' }, token);
        break;
      case 'table_open':
        open({ type: 'table' }, token);
        break;
      case 'tr_open':
        open({ type: 'tableRow' }, token);
        break;
      case 'th_open':
      case 'td_open':
        open({ type: token.type === 'th_open' ? 'tableHeader' : 'tableCell', attrs: { align: cellAlign(token) } }, token);
        break;
      case 'paragraph_close':
      case 'heading_close':
      case 'blockquote_close':
      case 'bullet_list_close':
      case 'ordered_list_close':
      case 'list_item_close':
      case 'table_close':
      case 'tr_close':
      case 'th_close':
      case 'td_close':
        close();
        break;
      case 'inline':
        appendInline(parent(), convertInline(token.children ?? []));
        break;
      case 'fence':
      case 'code_block':
        append(codeBlockNode(token), token);
        break;
      case 'hr':
        append({ type: 'horizontalRule' }, token);
        break;
      case 'video_embed':
        append({ type: 'videoEmbed', attrs: { url: token.meta?.url ?? canonicalVideoUrl(token.meta) } }, token);
        break;
      default:
        break; // thead/tbody 등 구조 토큰
    }
  }
  if (!doc.content.length) doc.content.push({ type: 'paragraph' });

  const lines = source.split('\n');
  const blocks = [];
  for (const { node, map, token } of topLevel) {
    if (!map) continue;
    const key = blockKey(node);
    if (!key) continue;
    let [start, end] = map;
    while (end > start && lines[end - 1].trim() === '') end -= 1;
    // 닫는 울타리가 없는 코드 블록은 뒤에 오는 내용을 삼키므로 원문을 쓰지 않는다.
    if (token.type === 'fence' && !isClosingFence(lines[end - 1], token.markup, end - start)) continue;
    // 들여쓴 원문은 바로 앞에 목록이 오면 그 목록 항목에 붙어 버릴 수 있다.
    blocks.push({ key, start, end, indented: /^[ \t]/.test(lines[start] ?? '') });
  }
  return { doc, sourceMap: { lines, blocks } };
}

function isClosingFence(line, markup, length) {
  if (length < 2 || !markup) return false;
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line ?? '');
  return Boolean(match && match[1][0] === markup[0] && match[1].length >= markup.length);
}

function normalizeSource(markdown) {
  return String(markdown ?? '').replace(/\r\n?/g, '\n');
}

function cellAlign(token) {
  const style = token.attrGet('style') || '';
  const match = /text-align:\s*(left|center|right)/.exec(style);
  return match ? match[1] : null;
}

function codeBlockNode(token) {
  const language = token.type === 'fence' ? (token.info || '').trim().split(/\s+/)[0] || null : null;
  const text = token.content.endsWith('\n') ? token.content.slice(0, -1) : token.content;
  return { type: 'codeBlock', attrs: { language }, ...(text ? { content: [{ type: 'text', text }] } : {}) };
}

function canonicalVideoUrl(video) {
  if (!video?.id) return '';
  return `https://www.youtube.com/watch?v=${video.id}${video.start ? `&t=${video.start}s` : ''}`;
}

function appendInline(target, nodes) {
  if (target.type === 'tableCell' || target.type === 'tableHeader') {
    target.content = [{ type: 'paragraph', ...(nodes.length ? { content: nodes } : {}) }];
    return;
  }
  if (nodes.length) target.content = (target.content ?? []).concat(nodes);
}

// 편집기 스키마의 내용 규칙에 맞춘다(목록 항목은 문단으로 시작, 인용·표 칸은 비지 않음).
function finishNode(node) {
  switch (node.type) {
    case 'listItem':
      if (!node.content?.length || node.content[0].type !== 'paragraph') (node.content ??= []).unshift({ type: 'paragraph' });
      break;
    case 'bulletList':
      // 모든 항목이 할 일이면 편집기의 할 일 목록(체크 상자)으로 만든다. 섞여 있으면 항목 표시만 남긴다.
      if (node.content?.length && node.content.every((item) => item.attrs?.task)) {
        node.type = 'taskList';
        node.content = node.content.map((item) => ({ type: 'taskItem', attrs: { checked: item.attrs.task !== ' ' }, content: item.content }));
      }
      break;
    case 'blockquote':
    case 'tableHeader':
    case 'tableCell':
      if (!node.content?.length) node.content = [{ type: 'paragraph' }];
      break;
    default:
      break;
  }
}

/** markdown-it inline 토큰 → 편집기 inline 노드 */
function convertInline(children) {
  const out = [];
  const marks = [];
  for (let i = 0; i < children.length; i++) {
    const token = children[i];
    switch (token.type) {
      case 'text':
        addText(out, token.content, marks);
        break;
      case 'code_inline':
        addText(out, token.content, [...marks, { type: 'code' }]);
        break;
      case 'softbreak':
      case 'hardbreak':
        out.push({ type: 'hardBreak' });
        break;
      case 'strong_open':
        marks.push({ type: 'bold' });
        break;
      case 'em_open':
        marks.push({ type: 'italic' });
        break;
      case 's_open':
        marks.push({ type: 'strike' });
        break;
      case 'strong_close':
        dropLastMark(marks, 'bold');
        break;
      case 'em_close':
        dropLastMark(marks, 'italic');
        break;
      case 's_close':
        dropLastMark(marks, 'strike');
        break;
      case 'link_open': {
        if (token.markup === 'wikilink' && token.meta) {
          out.push({ type: 'wikiLink', attrs: { title: token.meta.title, label: token.meta.label } });
          do i += 1;
          while (i < children.length && children[i].type !== 'link_close');
          break;
        }
        const title = token.attrGet('title');
        marks.push({ type: 'link', attrs: { href: readableLinkHref(token.attrGet('href') ?? ''), title: title || null } });
        break;
      }
      case 'link_close':
        dropLastMark(marks, 'link');
        break;
      case 'image':
        addImage(out, token, marks);
        break;
      default:
        if (token.content) addText(out, token.content, marks);
        break;
    }
  }
  return out;
}

function dropLastMark(marks, type) {
  for (let i = marks.length - 1; i >= 0; i--) {
    if (marks[i].type === type) {
      marks.splice(i, 1);
      return;
    }
  }
}

function normalizeMarks(marks) {
  const byType = new Map();
  for (const mark of marks) byType.set(mark.type, mark);
  return [...byType.values()].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

function addText(out, text, marks) {
  if (!text) return;
  const normalized = normalizeMarks(marks);
  const last = out[out.length - 1];
  if (last?.type === 'text' && JSON.stringify(last.marks ?? []) === JSON.stringify(normalized)) {
    last.text += text;
    return;
  }
  out.push(normalized.length ? { type: 'text', text, marks: normalized } : { type: 'text', text });
}

// markdown-it의 renderInlineAsText와 같은 방식으로 대체 텍스트를 만든다.
function inlineAsText(tokens) {
  let result = '';
  for (const token of tokens ?? []) {
    if (token.type === 'text') result += token.content;
    else if (token.type === 'image') result += inlineAsText(token.children);
    else if (token.type === 'softbreak' || token.type === 'hardbreak') result += '\n';
  }
  return result;
}

function addImage(out, token, marks) {
  const src = token.attrGet('src') || '';
  const alt = inlineAsText(token.children);
  const title = token.attrGet('title') || null;
  if (MEDIA_SRC_PATTERN.test(src) || parseVideoUrl(src)) {
    const link = marks.find((mark) => mark.type === 'link');
    out.push({ type: 'image', attrs: { src, alt, title }, ...(link ? { marks: [link] } : {}) });
  } else if (/^https?:\/\//i.test(src)) {
    // 외부 이미지는 문서에서도 링크로만 보이므로 편집기에서도 링크로 둔다.
    addText(out, alt || src, [...marks.filter((mark) => mark.type !== 'link'), { type: 'link', attrs: { href: readableLinkHref(src), title: null } }]);
  } else if (alt) {
    addText(out, alt, marks);
  }
}

// ===========================================================================
// 편집기 문서 → Markdown
// ===========================================================================

/**
 * 편집기 문서를 Markdown으로 바꾼다.
 * @param doc  편집기 문서. JSON({ type: 'doc', content }) 또는 ProseMirror 노드(toJSON이 있는 노드)
 * @param sourceMap  markdownToDoc이 돌려준 값. 주면 바뀌지 않은 블록은 원문을 그대로 쓴다.
 * @param options.cache  WeakMap. ProseMirror 노드를 넘길 때 블록별 변환 결과를 재사용한다.
 */
export function docToMarkdown(doc, sourceMap = null, { cache } = {}) {
  const items = [];
  for (const child of topLevelChildren(doc)) {
    const json = typeof child.toJSON === 'function' ? null : child;
    let key = cache?.get(child);
    let node = json;
    if (key === undefined) {
      node = json ?? child.toJSON();
      key = blockKey(node);
      cache?.set(child, key);
    }
    if (!key) continue;
    const typeName = node?.type ?? child.type?.name;
    const attrs = node?.attrs ?? child.attrs ?? {};
    items.push({
      key,
      source: -1,
      list: isListType(typeName) ? { type: typeName, marker: listMarker(typeName, attrs.marker) } : null,
      getNode: () => node ?? (node = child.toJSON()),
    });
  }
  return assemble(items, sourceMap);
}

function topLevelChildren(doc) {
  if (!doc) return [];
  if (Array.isArray(doc.content)) return doc.content;
  const children = [];
  if (typeof doc.forEach === 'function') doc.forEach((child) => children.push(child));
  return children;
}

function isListType(type) {
  return type === 'bulletList' || type === 'orderedList' || type === 'taskList';
}

// 글머리 목록과 할 일 목록은 같은 기호(- * +)를 써서, 붙어 있으면 한 목록으로 합쳐진다.
function sameListFamily(a, b) {
  return Boolean(a && b) && (a === 'orderedList') === (b === 'orderedList');
}

function listMarker(type, marker) {
  const options = type === 'orderedList' ? ORDERED_MARKERS : BULLET_MARKERS;
  return options.includes(marker) ? marker : options[0];
}

/** 블록 하나를 새로 쓴 Markdown. 원문 보존 비교의 열쇠로도 쓴다. */
function blockKey(node) {
  return serializeBlock(node, { list: false });
}

function assemble(items, sourceMap) {
  const blocks = sourceMap?.blocks ?? [];
  const lines = sourceMap?.lines ?? [];
  // 앞에서부터 같은 내용의 원문 블록을 찾는다(순서를 지키는 탐욕적 대응).
  let pointer = 0;
  for (const item of items) {
    for (let q = pointer; q < blocks.length; q++) {
      if (blocks[q].key === item.key) {
        item.source = q;
        pointer = q + 1;
        break;
      }
    }
  }

  let out = '';
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const prev = items[i - 1];
    const consecutive = Boolean(prev && prev.source >= 0 && item.source === prev.source + 1);
    if (item.source >= 0 && prev && !consecutive && prev.list && blocks[item.source].indented) item.source = -1;
    if (item.list) {
      // 같은 종류의 목록이 붙으면 한 목록으로 합쳐지므로 표시 기호를 달리한다.
      const next = items[i + 1];
      const avoid = new Set();
      if (sameListFamily(prev?.list?.type, item.list.type) && !consecutive) avoid.add(prev.list.marker);
      if (item.source < 0 && next?.source >= 0 && sameListFamily(next.list?.type, item.list.type)) avoid.add(next.list.marker);
      if (avoid.has(item.list.marker)) {
        const options = item.list.type === 'orderedList' ? ORDERED_MARKERS : BULLET_MARKERS;
        const marker = options.find((option) => !avoid.has(option)) ?? item.list.marker;
        if (marker !== item.list.marker) {
          item.source = -1;
          item.list = { ...item.list, marker };
          item.key = serializeList(item.getNode(), { list: false }, marker);
        }
      }
    }
    let text;
    if (item.source >= 0) {
      const block = blocks[item.source];
      text = lines.slice(block.start, block.end).join('\n');
    } else {
      text = item.key;
    }

    if (i === 0) {
      if (item.source === 0 && blocks[0].start > 0) out += `${lines.slice(0, blocks[0].start).join('\n')}\n`;
    } else if (prev.source >= 0 && item.source === prev.source + 1) {
      const gap = lines.slice(blocks[prev.source].end, blocks[item.source].start);
      out += `\n${gap.map((line) => `${line}\n`).join('')}`;
    } else {
      out += '\n\n';
    }
    out += text;
  }

  if (!items.length) return '';
  const last = items[items.length - 1];
  if (last.source >= 0 && last.source === blocks.length - 1) {
    const end = blocks[last.source].end;
    return end < lines.length ? `${out}\n${lines.slice(end).join('\n')}` : out;
  }
  // 원문이 줄바꿈 없이 끝났으면 그대로 따른다(마지막 줄이 바뀐 것처럼 보이지 않게).
  const endsWithNewline = !sourceMap || !blocks.length || lines[lines.length - 1] === '';
  return endsWithNewline ? `${out}\n` : out;
}

// ---------------------------------------------------------------------------
// 블록
// ---------------------------------------------------------------------------

function serializeBlocks(nodes, ctx) {
  const parts = [];
  let prevList = null;
  for (const node of nodes ?? []) {
    let text;
    if (isListType(node.type)) {
      let marker = listMarker(node.type, node.attrs?.marker);
      if (sameListFamily(prevList?.type, node.type) && prevList.marker === marker) {
        const options = node.type === 'orderedList' ? ORDERED_MARKERS : BULLET_MARKERS;
        marker = options.find((option) => option !== prevList.marker) ?? marker;
      }
      text = serializeList(node, ctx, marker);
      if (text) prevList = { type: node.type, marker };
    } else {
      text = serializeBlock(node, ctx);
      if (text) prevList = null;
    }
    if (text) parts.push(text);
  }
  return parts.join(ctx.tight ? '\n' : '\n\n');
}

function serializeBlock(node, ctx) {
  switch (node?.type) {
    case 'paragraph':
      return serializeTextblock(node.content, 'paragraph');
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
      const text = serializeTextblock(node.content, 'heading');
      return text ? `${'#'.repeat(level)} ${text}` : '#'.repeat(level);
    }
    case 'blockquote':
      return prefixLines(serializeBlocks(node.content, { list: false, tight: false }), '> ', '> ', { bare: '>', empty: '>' });
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return serializeList(node, ctx, listMarker(node.type, node.attrs?.marker));
    case 'codeBlock':
      return serializeCodeBlock(node);
    case 'horizontalRule':
      return ctx.list ? '___' : '---';
    case 'table':
      return serializeTable(node);
    case 'videoEmbed':
      return serializeVideo(node.attrs ?? {});
    case 'image':
    case 'wikiLink':
    case 'text':
    case 'hardBreak':
      return serializeTextblock([node], 'paragraph');
    default:
      return node?.content ? serializeBlocks(node.content, ctx) : '';
  }
}

// 첫 줄에는 first(목록 기호·인용 기호)를, 나머지 줄에는 rest(들여쓰기)를 붙인다. 빈 줄은 empty로 둔다.
function prefixLines(text, first, rest, { bare = first.trimEnd(), empty = '' } = {}) {
  if (!text) return '';
  return text
    .split('\n')
    .map((line, index) => {
      if (line) return `${index === 0 ? first : rest}${line}`;
      return index === 0 ? bare : empty;
    })
    .join('\n');
}

// 문단 다음에 빈 줄 없이 오면 앞 문단에 붙어 버리는 블록
function needsBlankLineAfterParagraph(node) {
  switch (node.type) {
    case 'paragraph':
    case 'videoEmbed':
    case 'table':
      return true;
    case 'orderedList':
      return Number(node.attrs?.start ?? 1) !== 1;
    case 'bulletList': {
      const first = node.content?.[0];
      return !first || (first.content ?? []).every(isBlank);
    }
    default:
      return false;
  }
}

function isBlank(node) {
  if (node.type !== 'paragraph') return false;
  return !(node.content ?? []).some((child) => (child.type === 'text' ? /\S/u.test(child.text ?? '') : child.type !== 'hardBreak'));
}

function canBeTight(list) {
  if (list.attrs?.tight === false) return false;
  return (list.content ?? []).every((item) => {
    const children = (item.content ?? []).filter((child) => !isBlank(child));
    return children.every((child, index) => index === 0 || children[index - 1].type !== 'paragraph' || !needsBlankLineAfterParagraph(child));
  });
}

function taskState(item) {
  if (item.type === 'taskItem') return item.attrs?.checked ? 'x' : ' ';
  const task = item.attrs?.task;
  if (task === ' ') return ' ';
  return task === 'x' || task === 'X' ? 'x' : null;
}

function serializeList(node, ctx, marker) {
  const ordered = node.type === 'orderedList';
  const start = ordered ? Math.max(0, Math.min(999999999, Number(node.attrs?.start ?? 1) || 0)) : 0;
  const tight = canBeTight(node);
  const items = (node.content ?? []).map((item, index) => {
    const bullet = ordered ? `${start + index}${marker}` : marker;
    let body = serializeBlocks(item.content, { list: true, tight });
    const task = taskState(item);
    if (task !== null) {
      // 할 일 표시는 첫 문단 앞에 붙인다. 첫 블록이 문단이 아니면 표시만 한 줄에 둔다.
      const box = `[${task}]`;
      const first = item.content?.[0];
      const textFirst = first?.type === 'paragraph' && !isBlank(first);
      body = !body ? box : textFirst ? `${box} ${body}` : `${box}\n${body}`;
    }
    return prefixLines(body, `${bullet} `, ' '.repeat(bullet.length + 1), { bare: bullet });
  });
  return items.join(tight ? '\n' : '\n\n');
}

function serializeCodeBlock(node) {
  const text = textOf(node);
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const language = String(node.attrs?.language ?? '').replace(/[\s`]/g, '');
  return `${fence}${language}\n${text ? `${text}\n` : ''}${fence}`;
}

function textOf(node) {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(textOf).join('');
}

function serializeVideo(attrs) {
  const url = String(attrs.url ?? '').trim();
  if (url && parseVideoUrl(url)) {
    const href = normalizeLinkHref(url);
    if (/^https?:\/\/\S+$/i.test(url) && wholeTextAutolink(url) === href) return url;
    if (!/[\s<>]/.test(url)) return `<${url}>`;
  }
  return canonicalVideoUrl(parseVideoUrl(url) ?? { id: attrs.videoId, start: attrs.start });
}

function serializeTable(node) {
  const rows = (node.content ?? []).filter((row) => row.type === 'tableRow');
  if (!rows.length) return '';
  const grid = rows.map((row) => {
    const cells = [];
    for (const cell of row.content ?? []) {
      cells.push(cell);
      const span = Math.max(1, Number(cell.attrs?.colspan ?? 1) || 1);
      for (let k = 1; k < span; k++) cells.push(null);
    }
    return cells;
  });
  const width = Math.max(1, ...grid.map((cells) => cells.length));
  const aligns = Array.from({ length: width }, (_, column) => {
    for (const cells of grid) {
      const align = cells[column]?.attrs?.align;
      if (align === 'left' || align === 'center' || align === 'right') return align;
    }
    return null;
  });
  const row = (cells) => `| ${Array.from({ length: width }, (_, column) => cellText(cells[column])).join(' | ')} |`;
  const delimiter = aligns.map((align) =>
    align === 'center' ? ':---:' : align === 'left' ? ':---' : align === 'right' ? '---:' : '---',
  );
  return [row(grid[0]), `| ${delimiter.join(' | ')} |`, ...grid.slice(1).map(row)].join('\n');
}

function cellText(cell) {
  if (!cell) return '';
  const inline = [];
  const collect = (node) => {
    for (const child of node.content ?? []) {
      if (child.type === 'paragraph' || child.type === 'heading') {
        if (inline.length) inline.push({ type: 'text', text: ' ' });
        inline.push(...(child.content ?? []));
      } else if (child.content) {
        collect(child);
      }
    }
  };
  collect(cell);
  return serializeTextblock(inline, 'cell');
}

// ---------------------------------------------------------------------------
// 문단 안쪽(inline)
// ---------------------------------------------------------------------------

/**
 * inline 노드 목록 → Markdown. kind: 'paragraph' | 'heading' | 'cell'
 * 줄바꿈(hardBreak)은 문단에서만 줄을 나누고, 제목·표 칸에서는 공백이 된다.
 */
function serializeTextblock(nodes, kind) {
  const units = toUnits(nodes ?? [], kind);
  const lines = [[]];
  for (const unit of units) {
    if (unit.t === 'br') lines.push([]);
    else lines[lines.length - 1].push(unit);
  }
  const out = lines.map((line) => serializeLine(line, kind));
  while (out.length && out[out.length - 1] === '') out.pop();
  // 빈 줄(줄바꿈 두 번)은 역슬래시 줄바꿈으로 남겨야 문단이 나뉘지 않는다.
  return out.map((line) => (line === '' ? '\\' : line)).join('\n');
}

function toUnits(nodes, kind) {
  const units = [];
  const pushChars = (text, em, link) => {
    for (const ch of String(text).replace(/[\r\n]+/g, ' ')) units.push({ t: 'ch', ch, em: new Set(em), link });
  };
  for (const node of nodes) {
    const marks = node.marks ?? [];
    const link = linkOf(marks);
    const em = EMPHASIS.filter((type) => marks.some((mark) => mark.type === type));
    switch (node.type) {
      case 'text': {
        const text = String(node.text ?? '');
        if (!text) break;
        if (marks.some((mark) => mark.type === 'code')) units.push({ t: 'code', text: text.replace(/[\r\n]+/g, ' '), em: new Set(em), link });
        else pushChars(text, em, link);
        break;
      }
      case 'hardBreak':
        if (kind === 'paragraph') units.push({ t: 'br' });
        else pushChars(' ', [], null);
        break;
      case 'image': {
        const md = imageMarkdown(node.attrs ?? {});
        if (md) units.push({ t: 'atom', md, first: '!', last: ')', em: new Set(), link });
        break;
      }
      case 'wikiLink': {
        const md = wikiLinkMarkdown(node.attrs ?? {});
        if (md) units.push({ t: 'atom', md, first: '[', last: ']', em: new Set(), link: null });
        else pushChars(node.attrs?.label || node.attrs?.title || '', em, link);
        break;
      }
      default:
        if (node.text) pushChars(node.text, em, link);
        else if (node.content) units.push(...toUnits(node.content, kind));
        break;
    }
  }
  // 이어진 코드 글자는 코드 한 덩어리로 합친다(서식은 공통인 것만).
  const merged = [];
  for (const unit of units) {
    const last = merged[merged.length - 1];
    if (unit.t === 'code' && last?.t === 'code' && linkKey(last.link) === linkKey(unit.link)) {
      last.text += unit.text;
      for (const type of [...last.em]) if (!unit.em.has(type)) last.em.delete(type);
    } else {
      merged.push(unit);
    }
  }
  return merged;
}

function linkOf(marks) {
  const mark = marks.find((item) => item.type === 'link');
  const href = String(mark?.attrs?.href ?? '').trim();
  if (!href || !isAllowedLink(href)) return null;
  return { href, title: mark.attrs?.title || null };
}

function linkKey(link) {
  return link ? `${normalizeLinkHref(link.href)}\u0000${link.title ?? ''}` : '';
}

function imageMarkdown(attrs) {
  const src = String(attrs.src ?? '').trim();
  if (!src || !(MEDIA_SRC_PATTERN.test(src) || parseVideoUrl(src))) return '';
  const alt = String(attrs.alt ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\`*_[\]<>&~|!]/g, '\\$&');
  return `![${alt}](${linkDestination(src)}${linkTitle(attrs.title)})`;
}

function wikiLinkMarkdown(attrs) {
  const title = normalizeTitle(attrs.title);
  if (validateTitle(title)) return '';
  const label = String(attrs.label ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[[\]]/g, '')
    .trim();
  return label && label !== title ? `[[${title}|${label}]]` : `[[${title}]]`;
}

function linkDestination(href) {
  return String(href)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\()]/g, '\\$&')
    .replace(/[ <>]/g, (ch) => encodeURIComponent(ch));
}

function linkTitle(title) {
  if (!title) return '';
  return ` "${String(title).replace(/[\r\n]+/g, ' ').replace(/["\\]/g, '\\$&')}"`;
}

// --- 한 줄 ---

const AUTOLINK_START = /^<(?:[a-zA-Z][a-zA-Z0-9+.-]{1,31}:|[^\s<>@]+@[^\s<>]+>)/;
const ENTITY_START = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/;
const ALNUM = /^[\p{L}\p{N}]$/u;
const RANK = { link: -1, bold: 0, italic: 1, strike: 2 };

function serializeLine(units, kind) {
  if (!units.length) return '';
  assignLinks(units);
  trimEmphasis(units);
  let text = '';
  // 한 번 써 보고, 글자로 남을 강조 기호가 있으면 그 가장자리 글자를 강조 밖으로 빼서 다시 쓴다.
  for (let round = 0; round < 40; round++) {
    computeEscapes(units, kind);
    const result = emitLine(units, kind);
    text = result.text;
    const failures = flankingFailures(result.raw, result.events, result.linkAt);
    if (!failures.length) break;
    for (const failure of failures) {
      // 링크 괄호에 붙어 실패하면 강조를 링크 안쪽으로 옮기고([**링크**](주소)), 아니면 가장자리 글자를 뺀다.
      if (failure.run && !failure.run.outer) failure.run.outer = true;
      else units[failure.unit]?.em?.delete(failure.type);
    }
    trimEmphasis(units);
  }
  if (verifyLine(text, units, kind)) return text;
  // 다시 읽은 결과가 다르면 서식을 하나씩 덜어 낸다(글자는 절대 바뀌지 않게).
  for (const type of ['strike', 'italic', 'bold']) {
    for (const unit of units) unit.em?.delete(type);
    computeEscapes(units, kind);
    text = emitLine(units, kind).text;
    if (verifyLine(text, units, kind)) return text;
  }
  return text;
}

const isSpaceUnit = (unit) => unit?.t === 'ch' && /\s/u.test(unit.ch);

// 같은 링크가 이어진 범위를 묶고, 자동 링크(주소만 쓰기)로 쓸 수 있는지 정한다.
function assignLinks(units) {
  let current = null;
  units.forEach((unit, index) => {
    if (!unit.link) {
      unit.run = null;
      current = null;
      return;
    }
    const key = linkKey(unit.link);
    if (!current || current.key !== key) current = { key, link: unit.link, start: index, end: index, style: 'explicit' };
    current.end = index;
    unit.run = current;
  });
  const runs = new Set(units.map((unit) => unit.run).filter(Boolean));
  for (const run of runs) run.style = linkStyle(units, run);
}

function linkStyle(units, run) {
  const inner = units.slice(run.start, run.end + 1);
  if (run.link.title || !inner.every((unit) => unit.t === 'ch' && unit.em.size === 0)) return 'explicit';
  const text = inner.map((unit) => unit.ch).join('');
  const href = wholeTextAutolink(text);
  if (!href || href !== normalizeLinkHref(run.link.href)) return 'explicit';
  const before = units[run.start - 1];
  const after = units[run.end + 1];
  // 앞뒤가 공백(또는 줄 끝)이어야 문서 보기에서도 같은 범위가 자동 링크가 된다.
  const free = (unit) => !unit || (isSpaceUnit(unit) && unit.em.size === 0);
  if (/^https?:\/\//i.test(text)) {
    const prevOk = !before || before.em?.size > 0 || !(before.t === 'ch' && /[A-Za-z0-9.+-]/.test(before.ch));
    if (free(after) && prevOk) return 'bare';
    return /[\s<>]/.test(text) ? 'explicit' : 'angle';
  }
  return free(before) && free(after) ? 'fuzzy' : 'explicit';
}

// 강조 범위 앞뒤의 공백은 강조 밖으로 뺀다(** 굵게** 는 강조가 되지 않는다).
function trimEmphasis(units) {
  for (const type of EMPHASIS) {
    let i = 0;
    while (i < units.length) {
      if (!units[i].em?.has(type)) {
        i += 1;
        continue;
      }
      let start = i;
      let end = i;
      while (end + 1 < units.length && units[end + 1].em?.has(type)) end += 1;
      i = end + 1;
      while (start <= end && isSpaceUnit(units[start])) units[start++].em.delete(type);
      while (end >= start && isSpaceUnit(units[end])) units[end--].em.delete(type);
    }
  }
}

function sameEm(a, b) {
  if (a.em.size !== b.em.size) return false;
  for (const type of a.em) if (!b.em.has(type)) return false;
  return true;
}

// 글자마다 Markdown에서 그대로 보이도록 필요한 역슬래시를 정한다.
function computeEscapes(units, kind) {
  const raw = units.map((unit) => (unit.t === 'ch' ? unit.ch : '\u0000')).join('');
  let offset = 0;
  const offsets = units.map((unit) => {
    const at = offset;
    offset += unit.t === 'ch' ? unit.ch.length : 1;
    return at;
  });
  units.forEach((unit, index) => {
    if (unit.t !== 'ch') return;
    if (unit.run && (unit.run.style === 'bare' || unit.run.style === 'angle')) {
      unit.out = unit.ch; // 자동 링크 주소는 그대로 쓴다
      return;
    }
    const neighbor = (other) => (other?.t === 'ch' && other.run === unit.run && sameEm(other, unit) ? other.ch : undefined);
    const prev = neighbor(units[index - 1]);
    const next = neighbor(units[index + 1]);
    const rest = () => raw.slice(offsets[index], offsets[index] + 48);
    let out = unit.ch;
    switch (unit.ch) {
      case '\\':
      case '*':
      case '`':
      case '[':
      case ']':
        out = `\\${unit.ch}`;
        break;
      case '|':
        if (kind !== 'cell') out = '\\|';
        break;
      case '_':
        if (!(prev && next && ALNUM.test(prev) && ALNUM.test(next))) out = '\\_';
        break;
      case '~':
        if (!prev || !next || prev === '~' || next === '~') out = '\\~';
        break;
      case '<':
        if (AUTOLINK_START.test(rest())) out = '\\<';
        break;
      case '&':
        if (ENTITY_START.test(rest())) out = '\\&';
        break;
      default:
        break;
    }
    unit.out = out;
  });
}

const isWhitespace = (ch) => ch === undefined || /\s/u.test(ch);
function isPunctuation(ch) {
  if (ch === undefined) return false;
  if (ch.codePointAt(0) > 0xffff) return false; // markdown-it은 UTF-16 한 글자 단위로 판단한다
  return /[\p{P}\p{S}]/u.test(ch);
}

// CommonMark: 강조 기호 묶음은 왼쪽/오른쪽 경계 조건을 만족해야 열리거나 닫힌다.
function canOpen(first, before) {
  return !isWhitespace(first) && (!isPunctuation(first) || isWhitespace(before) || isPunctuation(before));
}

function canClose(last, after) {
  return !isWhitespace(last) && (!isPunctuation(last) || isWhitespace(after) || isPunctuation(after));
}

function codeSpan(text) {
  const runs = new Set((text.match(/`+/g) ?? []).map((run) => run.length));
  let size = 1;
  while (runs.has(size)) size += 1;
  const ticks = '`'.repeat(size);
  const pad = /^`|`$/.test(text) || (/^ [\s\S]* $/.test(text) && /[^ ]/.test(text)) ? ' ' : '';
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

/**
 * 한 줄을 쓴다. 강조와 링크를 하나의 쌓기(stack)로 다뤄 항상 올바르게 겹치게 한다.
 * @returns {{ text: string, raw: string, events: { type, open, unit, at, size }[] }}
 */
function emitLine(units, kind) {
  let out = '';
  const events = [];
  const linkAt = new Map(); // 링크 괄호 위치 → 링크 범위
  const stack = [];
  let lineStart = kind === 'paragraph';
  let index = 0;
  // 줄 맨 앞 공백은 Markdown에서 사라지거나 들여쓰기가 되므로 쓰지 않는다.
  if (lineStart) while (index < units.length && isSpaceUnit(units[index])) index += 1;

  const wanted = (unit, entry) => (entry.type === 'link' ? unit.run === entry.run : Boolean(unit.em?.has(entry.type)));
  const extent = (entry, from) => {
    let count = 0;
    while (from + count < units.length && wanted(units[from + count], entry)) count += 1;
    return count;
  };
  const close = (entry, lastUnit) => {
    if (entry.type === 'link') {
      const tail = `](${linkDestination(entry.run.link.href)}${linkTitle(entry.run.link.title)})`;
      linkAt.set(out.length, entry.run);
      linkAt.set(out.length + tail.length - 1, entry.run);
      out += tail;
      return;
    }
    events.push({ type: entry.type, open: false, unit: lastUnit, at: out.length, size: DELIMITERS[entry.type].length });
    out += DELIMITERS[entry.type];
  };

  for (; index < units.length; index++) {
    const unit = units[index];
    let cut = stack.findIndex((entry) => !wanted(unit, entry));
    // 링크를 바깥에 두기로 한 범위에 들어갈 때는 열린 강조를 모두 닫고 링크부터 연다.
    if (unit.run?.outer && unit.run.style === 'explicit' && !stack.some((entry) => entry.run === unit.run)) cut = stack.length ? 0 : -1;
    if (cut >= 0) while (stack.length > cut) close(stack.pop(), index - 1);
    const candidates = [];
    if (unit.run?.style === 'explicit' && !stack.some((entry) => entry.type === 'link')) candidates.push({ type: 'link', run: unit.run });
    for (const type of EMPHASIS) {
      if (unit.em?.has(type) && !stack.some((entry) => entry.type === type)) candidates.push({ type });
    }
    // 더 길게 이어지는 서식을 바깥에 둔다. 길이가 같으면 링크를 바깥에 둔다([**굵은 링크**](주소)입니다).
    const forced = (entry) => (entry.type === 'link' && entry.run.outer ? 0 : 1);
    candidates.sort((a, b) => forced(a) - forced(b) || extent(b, index) - extent(a, index) || RANK[a.type] - RANK[b.type]);
    for (const entry of candidates) {
      if (entry.type === 'link') {
        linkAt.set(out.length, entry.run);
        out += '[';
      } else {
        events.push({ type: entry.type, open: true, unit: index, at: out.length, size: DELIMITERS[entry.type].length });
        out += DELIMITERS[entry.type];
      }
      stack.push(entry);
    }
    if (candidates.length) lineStart = false;

    if (unit.t === 'ch') {
      const { run } = unit;
      if (run?.style === 'angle' && index === run.start) out += '<';
      out += lineStart ? lineStartEscape(units, index) : unit.out;
      if (run?.style === 'angle' && index === run.end) out += '>';
    } else if (unit.t === 'code') {
      out += codeSpan(unit.text);
    } else {
      out += unit.md;
    }
    lineStart = false;
  }
  while (stack.length) close(stack.pop(), units.length - 1);

  const raw = out;
  let text = out.replace(/[ \t]+$/u, '');
  if (kind === 'heading' && /(^|[^\\])#$/.test(text)) text = `${text.slice(0, -1)}\\#`;
  if (kind === 'cell') text = text.replace(/\|/g, '\\|');
  return { text: text.trim(), raw, events, linkAt };
}

// 실제로 쓴 글자에서 강조 기호 묶음의 앞뒤 글자를 보고, 열리거나 닫히지 않을 기호를 찾는다.
function flankingFailures(text, events, linkAt) {
  const delimiters = new Map();
  for (const event of events) for (let k = 0; k < event.size; k++) delimiters.set(event.at + k, text[event.at]);
  const failures = [];
  for (const event of events) {
    const ch = text[event.at];
    let start = event.at;
    let end = event.at + event.size;
    while (delimiters.get(start - 1) === ch) start -= 1;
    while (delimiters.get(end) === ch) end += 1;
    const before = text[start - 1];
    const after = text[end];
    const ok = event.open ? canOpen(after, before) : canClose(before, after);
    if (ok) continue;
    // 여는 기호 바로 뒤가 링크의 [, 닫는 기호 바로 앞이 링크의 ) 인 경우
    const run = event.open ? linkAt.get(end) : linkAt.get(start - 1);
    failures.push({ unit: event.unit, type: event.type, run });
  }
  return failures;
}

// 줄 맨 앞에서 블록 문법(제목·목록·인용·표 구분선 등)으로 읽히지 않게 한다.
function lineStartEscape(units, index) {
  const unit = units[index];
  if (unit.out !== unit.ch || (unit.run && unit.run.style !== 'explicit' && unit.run.style !== 'fuzzy')) return unit.out;
  if ('#>+-=:'.includes(unit.ch)) return `\\${unit.ch}`;
  if (/[0-9]/.test(unit.ch)) {
    let j = index;
    while (j < units.length && j - index < 9 && units[j].t === 'ch' && /[0-9]/.test(units[j].ch)) j += 1;
    const marker = units[j];
    const after = units[j + 1];
    if (marker?.t === 'ch' && (marker.ch === '.' || marker.ch === ')') && (!after || isSpaceUnit(after))) {
      marker.out = `\\${marker.ch}`;
    }
  }
  return unit.out;
}

// 쓴 줄을 다시 읽어 글자·서식이 의도와 같은지 확인한다(링크 주소 비교는 제외).
function verifyLine(text, units, kind) {
  const source = kind === 'cell' ? text.replace(/\\\|/g, '|') : text;
  const parsed = toUnits(convertInline(parseInlineTokens(source, { keepWikilinks: true })), 'cell');
  return signature(parsed) === signature(units);
}

function signature(units) {
  const parts = units.map((unit) => {
    const em = EMPHASIS.filter((type) => unit.em?.has(type)).join('+');
    if (unit.t === 'ch') return `c${unit.ch}${em}`;
    if (unit.t === 'code') return `k${unit.text}${em}`;
    if (unit.t === 'atom') return `a${unit.md}`;
    return 'b';
  });
  // 줄 앞뒤 공백은 Markdown에서 없어지므로 비교하지 않는다.
  while (parts.length && /^c\s/u.test(parts[0])) parts.shift();
  while (parts.length && /^c\s/u.test(parts[parts.length - 1])) parts.pop();
  return parts.join('\u0001');
}

// 테스트·디버깅용
export const __test = { serializeTextblock, blockKey };
