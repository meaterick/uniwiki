import { LIMITS } from '@uniwiki/shared';
import { AppError, notFound } from './errors.js';

/** 목록·검색 공통 페이지 규약: page(1부터), pageSize(기본 20, 최대 50), 응답은 { items, page, pageSize, hasNext } */
export function parsePage(query) {
  const page = Number.parseInt(query?.page ?? '1', 10);
  const pageSize = Number.parseInt(query?.pageSize ?? String(LIMITS.PAGE_SIZE_DEFAULT), 10);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10_000) {
    throw new AppError(422, 'VALIDATION_ERROR', null, { fields: { page: 'page는 1 이상의 정수여야 합니다.' } });
  }
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > LIMITS.PAGE_SIZE_MAX) {
    throw new AppError(422, 'VALIDATION_ERROR', null, {
      fields: { pageSize: `pageSize는 1~${LIMITS.PAGE_SIZE_MAX} 사이여야 합니다.` },
    });
  }
  return { page, pageSize };
}

export function pageResponse({ page, pageSize }, { items, hasNext, ...rest }) {
  return { items, page, pageSize, hasNext, ...rest };
}

export function idParam(value) {
  if (!/^\d{1,15}$/.test(String(value))) throw notFound();
  return Number(value);
}

export function oneOf(value, allowed, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  if (!allowed.includes(value)) {
    throw new AppError(422, 'VALIDATION_ERROR', null, { fields: { value: `허용하지 않는 값: ${value}` } });
  }
  return value;
}
