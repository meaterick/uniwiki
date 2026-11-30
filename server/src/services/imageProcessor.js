// 이미지 전처리(W-04): 형식·크기 검사 → 방향 보정 → 리사이즈 → WebP 재인코딩(메타데이터 제거).
// 원본은 메모리에서만 다루고 저장하지 않는다. 1코어 서버를 고려해 동시 처리 수와 대기열을 제한한다.
import crypto from 'node:crypto';
import sharp from 'sharp';
import { AppError } from '../errors.js';

const ACCEPTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'heif']);

class Semaphore {
  constructor(limit, queueLimit) {
    this.limit = limit;
    this.queueLimit = queueLimit;
    this.active = 0;
    this.queue = [];
  }

  async run(task) {
    if (this.active >= this.limit) {
      if (this.queue.length >= this.queueLimit) throw new AppError(503, 'SERVER_BUSY');
      await new Promise((resolve) => this.queue.push(resolve));
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

export function createImageProcessor(mediaConfig) {
  sharp.cache(false);
  sharp.concurrency(1);
  const gate = new Semaphore(Math.max(1, mediaConfig.concurrency), mediaConfig.queueLimit);

  async function process(buffer) {
    const options = { limitInputPixels: mediaConfig.maxInputPixels, failOn: 'error', animated: false };
    let metadata;
    try {
      metadata = await sharp(buffer, options).metadata();
    } catch (error) {
      if (/pixel limit/i.test(error.message)) {
        throw new AppError(422, 'VALIDATION_ERROR', '이미지 해상도가 너무 큽니다.', {
          fields: { file: '이미지 해상도가 너무 큽니다.' },
        });
      }
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', '이미지 파일을 읽을 수 없습니다.');
    }
    if (!ACCEPTED_FORMATS.has(metadata.format)) {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'JPEG, PNG, WebP, GIF, AVIF 이미지만 올릴 수 있습니다.');
    }
    if ((metadata.width ?? 0) * (metadata.height ?? 0) > mediaConfig.maxInputPixels) {
      throw new AppError(422, 'VALIDATION_ERROR', '이미지 해상도가 너무 큽니다.', {
        fields: { file: '이미지 해상도가 너무 큽니다.' },
      });
    }

    let output;
    try {
      output = await sharp(buffer, options)
        .rotate()
        .resize({
          width: mediaConfig.maxDimension,
          height: mediaConfig.maxDimension,
          fit: 'inside',
          withoutEnlargement: true,
        })
        .webp({ quality: mediaConfig.quality, effort: 4 })
        .toBuffer({ resolveWithObject: true });
    } catch {
      throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', '이미지를 처리할 수 없습니다.');
    }
    if (output.data.length > mediaConfig.maxOutputBytes) {
      throw new AppError(413, 'PAYLOAD_TOO_LARGE', '처리한 이미지가 너무 큽니다.');
    }
    return {
      data: output.data,
      mime: 'image/webp',
      width: output.info.width,
      height: output.info.height,
      byteSize: output.data.length,
      originalFormat: metadata.format,
      originalByteSize: buffer.length,
      sha256: crypto.createHash('sha256').update(output.data).digest('hex'),
    };
  }

  return {
    process: (buffer) => gate.run(() => process(buffer)),
  };
}
