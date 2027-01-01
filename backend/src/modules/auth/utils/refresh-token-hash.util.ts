import { createHash } from 'node:crypto';

/** Como o refresh token é identificado no Redis e em `user_sessions`. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
