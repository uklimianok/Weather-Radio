/**
 * An expected error whose message is safe to show to the user
 * ("Login is taken", "You are banned until ..."). Anything else is a bug
 * and is logged, while the user only sees a generic message.
 */
export class AppError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

export const badRequest = (msg: string) => new AppError(400, msg);
export const unauthorized = (msg = 'Please log in first') => new AppError(401, msg);
export const forbidden = (msg = 'You are not allowed to do that') => new AppError(403, msg);
export const notFound = (msg = 'Not found') => new AppError(404, msg);
export const conflict = (msg: string) => new AppError(409, msg);
export const tooManyRequests = (msg = 'Slow down a little') => new AppError(429, msg);
