// 대학 목록 반영(seeds/universities.json 등). 주소 코드(slug)는 한글도 되고, 비워 두면 이름으로 만든다.
import { isValidUniversitySlug, makeUniversitySlug, normalizeUniversitySlug } from '@uniwiki/shared';

const PATTERNS = new Set(['none', 'dots', 'grid', 'diagonal', 'waves']);
const COLOR = /^#[0-9a-fA-F]{6}$/;

function check(item) {
  const label = item?.name ?? item?.slug ?? JSON.stringify(item);
  if (!item?.name || typeof item.name !== 'string') throw new Error(`name이 없습니다: ${label}`);
  if (item.slug != null && item.slug !== '' && !isValidUniversitySlug(normalizeUniversitySlug(item.slug))) {
    throw new Error(`slug는 한글·영문·숫자·하이픈 2~40자(숫자만은 안 됨)로 쓰거나 비워 두세요: ${item.slug}`);
  }
  if (item.themePrimary && !COLOR.test(item.themePrimary)) throw new Error(`themePrimary 형식 오류: ${label}`);
  if (item.themeSecondary && !COLOR.test(item.themeSecondary)) throw new Error(`themeSecondary 형식 오류: ${label}`);
  if (item.themePattern && !PATTERNS.has(item.themePattern)) throw new Error(`themePattern은 ${[...PATTERNS].join('|')}`);
}

/**
 * 대학 목록을 넣거나 고친다(주소 코드 기준).
 * - slug를 적으면 그 코드로 넣거나 고친다.
 * - slug를 비우면 같은 이름의 대학이 이미 있으면 그 코드를 그대로 쓰고, 없으면 shortName(없으면 name)으로 코드를 만든다.
 *   다른 대학이 이미 쓰는 코드면 뒤에 -2, -3 …을 붙인다.
 * @returns {Promise<{ slug: string, name: string, generated: boolean }[]>}
 */
export async function upsertUniversities(pool, items) {
  if (!Array.isArray(items)) throw new Error('대학 목록은 배열이어야 합니다.');
  items.forEach(check);
  const names = new Set();
  for (const item of items) {
    if (names.has(item.name)) throw new Error(`같은 이름이 두 번 있습니다: ${item.name}`);
    names.add(item.name);
  }

  const [rows] = await pool.query('SELECT slug, name FROM universities');
  const slugOwner = new Map(rows.map((row) => [normalizeUniversitySlug(row.slug), row.name]));
  const slugByName = new Map(rows.map((row) => [row.name, row.slug]));
  // 이번 목록에서 직접 정한 코드는 먼저 예약한다.
  const claimed = new Map();
  for (const item of items) {
    if (item.slug) claimed.set(normalizeUniversitySlug(item.slug), item.name);
  }

  const results = [];
  for (const item of items) {
    let slug = item.slug ? normalizeUniversitySlug(item.slug) : null;
    let generated = false;
    if (!slug) {
      slug = slugByName.get(item.name) ?? null;
      if (!slug) {
        const base = makeUniversitySlug(item.shortName) ?? makeUniversitySlug(item.name);
        if (!base) throw new Error(`주소 코드를 만들 수 없는 이름입니다. slug를 직접 적어 주세요: ${item.name}`);
        const taken = (candidate) =>
          (slugOwner.has(candidate) && slugOwner.get(candidate) !== item.name) ||
          (claimed.has(candidate) && claimed.get(candidate) !== item.name);
        slug = base;
        for (let n = 2; taken(slug); n++) {
          const suffix = `-${n}`;
          slug = `${[...base].slice(0, 40 - suffix.length).join('').replace(/-+$/, '')}${suffix}`;
        }
        generated = true;
      }
      claimed.set(normalizeUniversitySlug(slug), item.name);
    }
    await pool.query(
      `INSERT INTO universities (slug, name, short_name, theme_primary, theme_secondary, theme_pattern, tagline, monogram, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), short_name = VALUES(short_name), theme_primary = VALUES(theme_primary),
         theme_secondary = VALUES(theme_secondary), theme_pattern = VALUES(theme_pattern), tagline = VALUES(tagline),
         monogram = VALUES(monogram), sort_order = VALUES(sort_order), is_active = VALUES(is_active)`,
      [
        slug,
        item.name,
        item.shortName ?? null,
        item.themePrimary ?? '#2f5d8a',
        item.themeSecondary ?? null,
        item.themePattern ?? 'none',
        item.tagline ?? null,
        item.monogram ?? null,
        item.sortOrder ?? 0,
        item.isActive === false ? 0 : 1,
      ],
    );
    slugOwner.set(normalizeUniversitySlug(slug), item.name);
    results.push({ slug, name: item.name, generated });
  }
  return results;
}
