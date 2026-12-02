// 문서 편집기(TipTap) 스키마. 저장 형식(UniWiki Markdown)으로 그대로 표현할 수 있는 것만 둔다.
// - 밑줄·글자색처럼 Markdown에 없는 서식은 넣지 않는다.
// - 이미지는 서버에 올린 처리본(/api/media/{id})만, 영상은 YouTube만.
// - 표 칸은 한 줄(문단 하나). Markdown 표 칸에는 줄바꿈을 넣을 수 없다.
import { Extension, InputRule, Node, mergeAttributes, nodePasteRule } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Code } from '@tiptap/extension-code';
import { Link } from '@tiptap/extension-link';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { TableMap } from '@tiptap/pm/tables';
import { MEDIA_SRC_PATTERN, isAllowedLink, normalizeTitle, parseVideoUrl, validateTitle } from '@uniwiki/shared';

/** 같은 사이트의 처리본 이미지 주소면 /api/media/{id} 경로를, 아니면 null */
export function mediaPath(src) {
  if (!src) return null;
  try {
    const url = new URL(src, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    return MEDIA_SRC_PATTERN.test(url.pathname) ? url.pathname : null;
  } catch {
    return null;
  }
}

/** 위키 문서 주소(/u/{대학}/w/{제목})에서 제목을 꺼낸다. */
export function titleFromWikiHref(href) {
  try {
    const url = new URL(href ?? '', window.location.origin);
    if (url.origin !== window.location.origin) return null;
    const match = /^\/u\/[^/]+\/w\/([^/]+)\/?$/.exec(url.pathname);
    if (!match) return null;
    const title = normalizeTitle(decodeURIComponent(match[1]));
    return validateTitle(title) ? null : title;
  } catch {
    return null;
  }
}

function videoUrlFromEmbed(src) {
  const match = /youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]{11})(?:\?start=(\d+))?/.exec(src ?? '');
  if (!match) return null;
  return `https://www.youtube.com/watch?v=${match[1]}${match[2] ? `&t=${match[2]}s` : ''}`;
}

export function formatSeconds(total) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h ? `${h}시간` : '', m ? `${m}분` : '', s || (!h && !m) ? `${s}초` : ''].filter(Boolean).join(' ');
}

// [[문서 제목|보일 글자]] — 같은 대학의 다른 문서로 가는 링크(글자 덩어리 하나로 다룬다)
export const WikiLink = Node.create({
  name: 'wikiLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  marks: '',

  addAttributes() {
    return {
      title: { default: '' },
      label: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-wiki-title]',
        getAttrs: (element) => ({ title: element.getAttribute('data-wiki-title') ?? '', label: element.textContent ?? '' }),
      },
      {
        // 위키 문서 화면에서 복사해 붙여 넣은 문서 링크
        tag: 'a.wikilink[href]',
        priority: 100,
        getAttrs: (element) => {
          const title = titleFromWikiHref(element.getAttribute('href'));
          return title ? { title, label: element.textContent?.trim() || title } : false;
        },
      },
    ];
  },

  renderHTML({ node }) {
    const { title, label } = node.attrs;
    return ['span', { 'data-wiki-title': title, class: 'rich-wikilink', title: `문서: ${title}` }, label || title];
  },

  renderText({ node }) {
    return node.attrs.label || node.attrs.title;
  },

  // [[문서 제목]]·[[문서 제목|보일 글자]]를 쓰거나 붙여 넣으면 문서 링크로 바꾼다.
  addInputRules() {
    const { type } = this;
    return [
      new InputRule({
        find: WIKI_PATTERN_END,
        handler: ({ state, range, match }) => {
          const attributes = wikiAttributes(match);
          if (!attributes) return null; // 제목으로 쓸 수 없으면 글자 그대로 둔다
          const { tr } = state;
          let end = range.to;
          // 방금 친 마지막 글자(])는 아직 문서에 없으므로 넣은 뒤 함께 바꾼다.
          if (range.to - range.from < match[0].length) {
            tr.insertText(match[0][match[0].length - 1], range.from + match[0].length - 1);
            end = range.from + match[0].length;
          }
          tr.replaceWith(range.from, end, type.create(attributes)).scrollIntoView();
          return undefined;
        },
      }),
    ];
  },

  addPasteRules() {
    return [nodePasteRule({ find: WIKI_PATTERN_GLOBAL, type: this.type, getAttributes: wikiAttributes })];
  },
});

const WIKI_TITLE_CHARS = '[^/\\\\?#%<>[\\]{}|"`^\\n]+';
// 1번 묶음이 [[…]] 전체여야 TipTap 입력 규칙이 그 전체를 문서 링크로 바꾼다.
const WIKI_PATTERN = `(\\[\\[(${WIKI_TITLE_CHARS})(?:\\|([^[\\]\\n]+))?\\]\\])`;
const WIKI_PATTERN_END = new RegExp(`${WIKI_PATTERN}$`);
const WIKI_PATTERN_GLOBAL = new RegExp(WIKI_PATTERN, 'g');

function wikiAttributes(match) {
  const title = normalizeTitle(match[2]);
  if (validateTitle(title)) return false;
  return { title, label: (match[3] ?? '').trim() || title };
}

// YouTube 영상(주소만 한 줄에 쓴 문단). 편집기에서는 카드로 보여 준다.
export const VideoEmbed = Node.create({
  name: 'videoEmbed',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return { url: { default: '' } };
  },

  parseHTML() {
    return [
      { tag: 'div[data-video-url]', getAttrs: (element) => ({ url: element.getAttribute('data-video-url') ?? '' }) },
      {
        // 위키 문서 화면에서 복사한 영상
        tag: 'div.video-embed',
        priority: 60,
        getAttrs: (element) => {
          const url = videoUrlFromEmbed(element.querySelector('iframe')?.getAttribute('src'));
          return url ? { url } : false;
        },
      },
    ];
  },

  renderHTML({ node }) {
    const video = parseVideoUrl(node.attrs.url);
    return [
      'div',
      { class: 'rich-video', 'data-video-url': node.attrs.url, contenteditable: 'false' },
      ['div', { class: 'rich-video__screen', 'aria-hidden': 'true' }, ['span', { class: 'rich-video__play' }, '▶']],
      [
        'div',
        { class: 'rich-video__meta' },
        ['strong', {}, 'YouTube 동영상'],
        ['span', { class: 'rich-video__url' }, node.attrs.url],
        ['span', {}, video?.start ? `${formatSeconds(video.start)}부터 재생` : '문서에서는 영상 플레이어로 보여요'],
      ],
    ];
  },

  renderText({ node }) {
    return node.attrs.url;
  },
});

// 처리본 이미지(문단 안 글자처럼 다룬다). 다른 사이트 이미지는 붙여 넣어도 받지 않는다.
export const MediaImage = Image.extend({
  addAttributes() {
    return {
      src: { default: null },
      alt: { default: '' },
      title: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'img[src]',
        getAttrs: (element) => {
          const src = mediaPath(element.getAttribute('src'));
          return src ? { src, alt: element.getAttribute('alt') ?? '', title: element.getAttribute('title') || null } : false;
        },
      },
      {
        tag: 'span[data-video-src]',
        getAttrs: (element) => ({ src: element.getAttribute('data-video-src'), alt: element.getAttribute('title') ?? '' }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    if (MEDIA_SRC_PATTERN.test(node.attrs.src ?? '')) {
      return ['img', mergeAttributes({ class: 'md-image', loading: 'lazy' }, HTMLAttributes)];
    }
    // ![설명](YouTube 주소) 형식: 문서에서는 글 사이의 영상으로 보인다.
    return ['span', { class: 'rich-chip', 'data-video-src': node.attrs.src, title: node.attrs.alt ?? '' }, `▶ ${node.attrs.alt || 'YouTube 영상'}`];
  },
}).configure({ inline: true, allowBase64: false });

// Markdown 목록의 촘촘함(항목 사이 빈 줄)과 표시 기호(- * +, . ))를 보존한다.
// 할 일과 일반 항목이 섞인 목록은 항목에 할 일 표시(task: ' ' 또는 'x')만 남긴다.
const ListAttributes = Extension.create({
  name: 'listAttributes',
  addGlobalAttributes() {
    return [
      {
        types: ['bulletList', 'orderedList', 'taskList'],
        attributes: {
          tight: { default: true, rendered: false },
          marker: { default: null, rendered: false },
        },
      },
      {
        types: ['listItem'],
        attributes: {
          task: {
            default: null,
            parseHTML: (element) => element.getAttribute('data-task'),
            renderHTML: (attributes) => (attributes.task ? { 'data-task': attributes.task } : {}),
          },
        },
      },
    ];
  },
});

// --- 표 도우미 ---

function cellContext(state) {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const role = $from.node(depth).type.spec.tableRole;
    if (role === 'cell' || role === 'header_cell') {
      const tableDepth = depth - 2;
      const table = $from.node(tableDepth);
      const tableStart = $from.start(tableDepth);
      const map = TableMap.get(table);
      const rect = map.findCell($from.before(depth) - tableStart);
      return { table, tableStart, map, rect };
    }
  }
  return null;
}

/** 표 칸에서 Enter: 아래 칸으로(마지막 줄이면 줄을 더한다). 스프레드시트와 같은 동작. */
export function moveToCellBelow(editor) {
  const context = cellContext(editor.state);
  if (!context) return false;
  const { map, rect, tableStart } = context;
  if (rect.bottom >= map.height) {
    editor.chain().addRowAfter().run();
    const next = cellContext(editor.state);
    if (!next || next.rect.bottom >= next.map.height) return true;
    return moveToCellBelow(editor);
  }
  const below = map.map[rect.bottom * map.width + rect.left];
  editor.chain().setTextSelection(tableStart + below + 2).scrollIntoView().run();
  return true;
}

/** 지금 칸이 속한 열 전체의 정렬을 바꾼다(Markdown 표는 열 단위로 정렬한다). */
export function setColumnAlign(editor, align) {
  const context = cellContext(editor.state);
  if (!context) return false;
  const { table, tableStart, map, rect } = context;
  const tr = editor.state.tr;
  const seen = new Set();
  for (let row = 0; row < map.height; row++) {
    const offset = map.map[row * map.width + rect.left];
    if (seen.has(offset)) continue;
    seen.add(offset);
    const cell = table.nodeAt(offset);
    if (cell) tr.setNodeMarkup(tableStart + offset, null, { ...cell.attrs, align });
  }
  editor.view.dispatch(tr);
  editor.commands.focus();
  return true;
}

export function columnAlign(state) {
  const context = cellContext(state);
  if (!context) return null;
  const { table, map, rect } = context;
  return table.nodeAt(map.map[rect.left])?.attrs.align ?? null;
}

export function isInTableCell(editor) {
  return Boolean(cellContext(editor.state));
}

const EditorShortcuts = Extension.create({
  name: 'uniwikiShortcuts',
  priority: 200,
  addOptions() {
    return { onLink: null };
  },
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => {
        this.options.onLink?.();
        return true;
      },
      Enter: ({ editor }) => (isInTableCell(editor) ? moveToCellBelow(editor) : false),
      // 표 칸 안에서는 줄을 바꿀 수 없다(Markdown 표 형식)
      'Shift-Enter': ({ editor }) => isInTableCell(editor),
      'Mod-Enter': ({ editor }) => isInTableCell(editor),
    };
  },
});

export function createExtensions({ placeholder, onLink }) {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      underline: false,
      code: false,
      link: false,
      dropcursor: { color: 'currentColor', width: 2 },
    }),
    // 링크 끝에서 이어 쓴 글자는 링크에 들어가지 않는다(워드와 같은 동작).
    Link.extend({ inclusive: () => false }).configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      defaultProtocol: 'https',
      HTMLAttributes: { target: null, rel: null, class: null },
      isAllowedUri: (url) => isAllowedLink(url),
      // 문서 보기에서도 링크가 되는 형태만 자동으로 링크로 만든다.
      shouldAutoLink: (url) => /^(https?:\/\/|www\.)/i.test(url) || /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(url),
    }),
    // 코드 글자에도 굵게·링크를 함께 줄 수 있게 한다(Markdown에서 표현 가능).
    Code.extend({ excludes: 'code' }),
    MediaImage,
    WikiLink,
    VideoEmbed,
    Table.configure({ resizable: false, allowTableNodeSelection: false }),
    TableRow,
    TableHeader.extend({ content: 'paragraph' }),
    TableCell.extend({ content: 'paragraph' }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder, includeChildren: false }),
    ListAttributes,
    EditorShortcuts.configure({ onLink }),
  ];
}
