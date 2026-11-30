import { ERROR_MESSAGES } from '@uniwiki/shared';

/** API 오류. 프론트는 code로 상황을 구분한다. */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message || ERROR_MESSAGES[code] || code);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const authRequired = () => new AppError(401, 'AUTH_REQUIRED');
export const writeForbidden = (message) => new AppError(403, 'WRITE_FORBIDDEN', message);
export const forbidden = (code = 'FORBIDDEN', message) => new AppError(403, code, message);
export const notFound = (message) => new AppError(404, 'NOT_FOUND', message);
export const conflict = (code, details, message) => new AppError(409, code, message, details);

/** fields: { 필드명: '오류 메시지' } */
export function validationError(fields, message) {
  return new AppError(422, 'VALIDATION_ERROR', message, { fields });
}

/** 여러 필드 검사 결과를 모아 한 번에 던진다. */
export class FieldErrors {
  constructor() {
    this.fields = {};
  }

  add(field, message) {
    if (!this.fields[field]) this.fields[field] = message;
    return this;
  }

  get any() {
    return Object.keys(this.fields).length > 0;
  }

  throwIfAny() {
    if (this.any) throw validationError(this.fields);
  }
}

export function isDuplicateKey(error, keyName) {
  return error?.code === 'ER_DUP_ENTRY' && (!keyName || String(error.sqlMessage).includes(keyName));
}
