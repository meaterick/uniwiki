// 편집기 공통: 이미지 올리기(서버가 크기 조정·재인코딩·메타데이터 제거 후 /api/media/{id}로 돌려준다)
import { api } from '../api.js';

export const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/gif,image/avif';

export function imageFiles(files) {
  return [...(files ?? [])].filter((file) => file.type.startsWith('image/'));
}

/** 파일 이름으로 대체 텍스트(설명)를 만든다. */
export function altFromFile(file) {
  return file.name.replace(/\.[^.]+$/, '').replace(/[[\]]/g, '').trim() || '이미지';
}

/** 이미지 하나를 올리고 { url, alt }를 돌려준다. */
export async function uploadImage(file) {
  const form = new FormData();
  form.append('file', file);
  const media = await api.upload('/api/media', form);
  return { url: media.url, alt: altFromFile(file) };
}
