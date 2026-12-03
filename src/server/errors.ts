import { translate, type Key, type Params } from '../shared/i18n/index.ts';

/**
 * An expected error whose message is safe to show to the user
 * ("Login is taken", "You are banned until ..."). Anything else is a bug
 * and is logged, while the user only sees a generic message.
 *
 * It carries a translation key + parameters. The browser shows it in the
 * user's language; `message` is the English text, for logs and old clients.
 */
export class AppError extends Error {
  readonly status: number;
  readonly code: Key;
  readonly params: Params | undefined;

  constructor(status: number, code: Key, params?: Params) {
    super(translate('en', code, params));
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.params = params;
  }

  /** What goes over the wire, both in HTTP answers and socket acknowledgements. */
  toJSON() {
    return { error: this.message, code: this.code, ...(this.params ? { params: this.params } : {}) };
  }
}

export const badRequest = (code: Key = 'err.badRequest', params?: Params) => new AppError(400, code, params);
export const unauthorized = (code: Key = 'err.unauthorized', params?: Params) => new AppError(401, code, params);
export const forbidden = (code: Key = 'err.forbidden', params?: Params) => new AppError(403, code, params);
export const notFound = (code: Key = 'err.notFound', params?: Params) => new AppError(404, code, params);
export const conflict = (code: Key, params?: Params) => new AppError(409, code, params);
export const tooManyRequests = (code: Key = 'err.tooMany', params?: Params) => new AppError(429, code, params);
