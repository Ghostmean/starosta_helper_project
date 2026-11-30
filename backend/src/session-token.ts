import { createHmac, timingSafeEqual } from 'node:crypto';
import { UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';

const sessionLifetimeSeconds = 7 * 24 * 60 * 60;

function sessionSecret(): string {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new ServiceUnavailableException(
      'Вход пока недоступен: настройте AUTH_SESSION_SECRET длиной не менее 32 символов.',
    );
  }
  return secret;
}

export function assertSessionConfiguration(): void {
  sessionSecret();
}

function signature(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function createSessionToken(
  appUserId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString(
    'base64url',
  );
  const payload = Buffer.from(
    JSON.stringify({ sub: appUserId, iat: nowSeconds, exp: nowSeconds + sessionLifetimeSeconds }),
  ).toString('base64url');
  const unsignedToken = `${header}.${payload}`;
  return `${unsignedToken}.${signature(unsignedToken, sessionSecret())}`;
}

export function verifySessionToken(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): string {
  const parts = token.split('.');
  if (parts.length !== 3) throw new UnauthorizedException('Сессия недействительна.');

  const unsignedToken = `${parts[0]}.${parts[1]}`;
  const expectedSignature = Buffer.from(signature(unsignedToken, sessionSecret()));
  const suppliedSignature = Buffer.from(parts[2]);
  if (
    suppliedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(suppliedSignature, expectedSignature)
  ) {
    throw new UnauthorizedException('Сессия недействительна.');
  }

  try {
    const payload: unknown = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (
      typeof payload !== 'object' ||
      payload === null ||
      !('sub' in payload) ||
      typeof payload.sub !== 'string' ||
      !('exp' in payload) ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSeconds
    ) {
      throw new Error('Invalid session payload');
    }
    return payload.sub;
  } catch {
    throw new UnauthorizedException('Сессия недействительна.');
  }
}

export const SESSION_COOKIE_NAME = 'starosta_session';
export const SESSION_MAX_AGE_SECONDS = sessionLifetimeSeconds;

export function readSessionCookie(cookieHeader?: string): string | undefined {
  if (!cookieHeader) return undefined;
  const cookie = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!cookie) return undefined;
  try {
    return decodeURIComponent(cookie.slice(SESSION_COOKIE_NAME.length + 1));
  } catch {
    throw new UnauthorizedException('Сессия недействительна.');
  }
}
