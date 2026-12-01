// 웹 설정 화면(/setup, 운영 → 설정)에서 바꾸는 값. 서버에 접속하지 않고 운영할 수 있게 하려고
// 환경 변수 대신 이 파일(SETTINGS_FILE, 권한 0600)에 저장한다. DB 백업에는 들어가지 않는다.
//   googleClientId, googleClientSecret : Google 로그인
//   adminEmails                        : 이 이메일로 로그인·가입하면 운영자가 된다
//   discordWebhookUrl                  : 경보 채널(서버의 운영 스크립트가 읽는다)
//   domain                             : 바꾸고 싶은 도메인(서버의 root 도우미가 Nginx·인증서에 반영)
import fs from 'node:fs';
import path from 'node:path';

export function createSettingsStore(filePath) {
  let cache = null;
  let cachedMtime = -1;

  function get() {
    try {
      const stat = fs.statSync(filePath);
      if (cache && stat.mtimeMs === cachedMtime) return cache;
      cache = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      cachedMtime = stat.mtimeMs;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      cache = {};
      cachedMtime = -1;
    }
    return cache;
  }

  function update(patch) {
    const next = { ...get(), ...patch, updatedAt: new Date().toISOString() };
    for (const [key, value] of Object.entries(next)) if (value === undefined || value === null) delete next[key];
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const temp = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temp, filePath);
    cache = next;
    cachedMtime = fs.statSync(filePath).mtimeMs;
    return next;
  }

  return { get, update, path: filePath };
}

/** 설정 파일 값이 환경 변수보다 우선한다. */
export function effectiveGoogleConfig(config, settings) {
  const values = settings.get();
  return {
    clientId: values.googleClientId || config.google.clientId,
    clientSecret: values.googleClientSecret || config.google.clientSecret,
    redirectUri: config.google.redirectUri,
  };
}

export function adminEmailsFrom(settings) {
  return (settings.get().adminEmails ?? []).map((email) => String(email).trim().toLowerCase()).filter(Boolean);
}
