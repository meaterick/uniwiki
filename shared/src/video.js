// 외부 영상은 URL만 저장하고, 허용 서비스(YouTube)만 임베드한다.

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
]);

export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube-nocookie.com';

function parseStart(value) {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!match || match[0] === '') return null;
  const [, h = 0, m = 0, s = 0] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
}

/**
 * YouTube 주소를 해석한다. 허용하지 않는 주소면 null.
 * @returns {{ provider: 'youtube', id: string, start: number | null } | null}
 */
export function parseVideoUrl(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  let id = null;
  if (host === 'youtu.be') {
    id = url.pathname.slice(1).split('/')[0];
  } else if (url.pathname === '/watch') {
    id = url.searchParams.get('v');
  } else {
    const match = /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname);
    if (match) id = match[1];
  }
  if (!id || !YOUTUBE_ID.test(id)) return null;
  const start = parseStart(url.searchParams.get('t') ?? url.searchParams.get('start'));
  return { provider: 'youtube', id, start };
}

export function videoEmbedUrl(video) {
  const query = video.start ? `?start=${video.start}` : '';
  return `${YOUTUBE_EMBED_ORIGIN}/embed/${video.id}${query}`;
}
