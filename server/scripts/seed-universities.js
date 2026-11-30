#!/usr/bin/env node
// 대학 목록을 seeds/universities.json(또는 인자로 준 파일)에서 읽어 넣거나 고친다(slug 기준).
// 사용법: npm run seed            /  npm run seed -- ./my-universities.json
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig, SERVER_ROOT } from '../src/config.js';
import { createPool } from '../src/db.js';

const PATTERNS = new Set(['none', 'dots', 'grid', 'diagonal', 'waves']);
const COLOR = /^#[0-9a-fA-F]{6}$/;

const file = process.argv[2] ? path.resolve(process.argv[2]) : path.join(SERVER_ROOT, 'seeds', 'universities.json');
const items = JSON.parse(await fs.readFile(file, 'utf8'));
const config = loadConfig();
const pool = createPool(config.db);
try {
  for (const item of items) {
    if (!/^[a-z0-9-]{2,40}$/.test(item.slug)) throw new Error(`slug는 영문 소문자·숫자·하이픈 2~40자: ${item.slug}`);
    if (!item.name) throw new Error(`name이 없습니다: ${item.slug}`);
    if (item.themePrimary && !COLOR.test(item.themePrimary)) throw new Error(`themePrimary 형식 오류: ${item.slug}`);
    if (item.themeSecondary && !COLOR.test(item.themeSecondary)) throw new Error(`themeSecondary 형식 오류: ${item.slug}`);
    if (item.themePattern && !PATTERNS.has(item.themePattern)) throw new Error(`themePattern은 ${[...PATTERNS].join('|')}`);
    await pool.query(
      `INSERT INTO universities (slug, name, short_name, theme_primary, theme_secondary, theme_pattern, tagline, monogram, sort_order, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), short_name = VALUES(short_name), theme_primary = VALUES(theme_primary),
         theme_secondary = VALUES(theme_secondary), theme_pattern = VALUES(theme_pattern), tagline = VALUES(tagline),
         monogram = VALUES(monogram), sort_order = VALUES(sort_order), is_active = VALUES(is_active)`,
      [
        item.slug,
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
    console.log(`대학 반영: ${item.slug} ${item.name}`);
  }
} finally {
  await pool.end();
}
