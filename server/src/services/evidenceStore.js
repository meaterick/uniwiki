// 학생 인증 증빙 원본 저장소.
// - DB 밖 전용 디렉터리(EVIDENCE_DIR)에 AES-256-GCM으로 암호화해 저장한다. DB 백업·로그에 원본이 들어가지 않는다.
// - 이 디렉터리는 백업 대상에서 반드시 제외한다(docs/server-setup.md).
// - 심사 직후 승인·반려와 관계없이 삭제한다. 이미 없는 파일은 삭제 완료로 본다.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const VERSION = 1;
const KEY_PATTERN = /^[a-f0-9]{32}$/;

function resolveKey(base64Key, { allowDevKey }) {
  if (base64Key) return Buffer.from(base64Key, 'base64');
  if (!allowDevKey) throw new Error('EVIDENCE_KEY가 설정되지 않았습니다.');
  // 개발용 고정 키(운영에서는 loadConfig가 EVIDENCE_KEY를 강제한다)
  return crypto.createHash('sha256').update('uniwiki-dev-evidence-key').digest();
}

export function createEvidenceStore({ dir, key, allowDevKey = false }) {
  const secret = resolveKey(key, { allowDevKey });
  const fileFor = (storageKey) => {
    if (!KEY_PATTERN.test(storageKey)) throw new Error('잘못된 증빙 저장 키');
    return path.join(dir, `${storageKey}.bin`);
  };

  async function ensureDir() {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  }

  return {
    dir,

    /** 원본을 암호화해 저장하고 저장 키를 돌려준다. */
    async put(buffer) {
      await ensureDir();
      const storageKey = crypto.randomBytes(16).toString('hex');
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv);
      cipher.setAAD(Buffer.from(storageKey));
      const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
      const payload = Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), encrypted]);
      const target = fileFor(storageKey);
      const temp = `${target}.${process.pid}.tmp`;
      await fs.writeFile(temp, payload, { mode: 0o600, flag: 'wx' });
      await fs.rename(temp, target);
      return storageKey;
    },

    async get(storageKey) {
      const payload = await fs.readFile(fileFor(storageKey));
      if (payload[0] !== VERSION) throw new Error('알 수 없는 증빙 파일 형식');
      const iv = payload.subarray(1, 13);
      const tag = payload.subarray(13, 29);
      const decipher = crypto.createDecipheriv('aes-256-gcm', secret, iv);
      decipher.setAAD(Buffer.from(storageKey));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(payload.subarray(29)), decipher.final()]);
    },

    /** 원본을 지운다. 이미 없으면 성공으로 본다. 그 밖의 오류는 던져서 재시도하게 한다. */
    async remove(storageKey) {
      try {
        await fs.unlink(fileFor(storageKey));
        return 'DELETED';
      } catch (error) {
        if (error.code === 'ENOENT') return 'ALREADY_GONE';
        throw error;
      }
    },

    /** 디렉터리에 있는 저장 키와 수정 시각 목록(고아 파일 정리용) */
    async list() {
      await ensureDir();
      const entries = await fs.readdir(dir);
      const result = [];
      for (const entry of entries) {
        const match = /^([a-f0-9]{32})\.bin(?:\.\d+\.tmp)?$/.exec(entry);
        if (!match) continue;
        const stat = await fs.stat(path.join(dir, entry)).catch(() => null);
        if (stat) result.push({ storageKey: match[1], file: entry, mtime: stat.mtime, temp: entry.endsWith('.tmp') });
      }
      return result;
    },

    async removeFile(file) {
      await fs.unlink(path.join(dir, path.basename(file))).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
      });
    },
  };
}

/** 파일 앞부분(매직 바이트)으로 증빙 형식을 판별한다. 클라이언트가 보낸 MIME은 믿지 않는다. */
export function detectEvidenceType(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}
