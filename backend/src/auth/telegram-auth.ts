import { createHmac, timingSafeEqual } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}

export function verifyTelegramInitData(
  initData: string,
  botToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): TelegramUser {
  const parameters = new URLSearchParams(initData);
  const hash = parameters.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) {
    throw new UnauthorizedException('Не удалось подтвердить аккаунт Telegram.');
  }

  const allEntries = [...parameters.entries()];
  if (new Set(allEntries.map(([key]) => key)).size !== allEntries.length) {
    throw new UnauthorizedException('Некорректные данные Telegram.');
  }
  const entries = allEntries.filter(([key]) => key !== 'hash');

  const dataCheckString = entries
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expectedHash = createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest();
  const suppliedHash = Buffer.from(hash, 'hex');
  if (
    suppliedHash.length !== expectedHash.length ||
    !timingSafeEqual(suppliedHash, expectedHash)
  ) {
    throw new UnauthorizedException('Не удалось подтвердить аккаунт Telegram.');
  }

  const authDate = Number(parameters.get('auth_date'));
  if (
    !Number.isInteger(authDate) ||
    authDate > nowSeconds + 60 ||
    nowSeconds - authDate > 24 * 60 * 60
  ) {
    throw new UnauthorizedException('Данные Telegram устарели. Перезапустите Mini App.');
  }

  let user: unknown;
  try {
    user = JSON.parse(parameters.get('user') ?? '');
  } catch {
    throw new UnauthorizedException('В данных Telegram отсутствует пользователь.');
  }
  if (
    typeof user !== 'object' ||
    user === null ||
    !('id' in user) ||
    typeof user.id !== 'number' ||
    !Number.isSafeInteger(user.id) ||
    !('first_name' in user) ||
    typeof user.first_name !== 'string'
  ) {
    throw new UnauthorizedException('В данных Telegram отсутствует пользователь.');
  }

  const telegramUser: TelegramUser = {
    id: user.id,
    first_name: user.first_name,
  };
  if ('last_name' in user && typeof user.last_name === 'string') {
    telegramUser.last_name = user.last_name;
  }
  if ('username' in user && typeof user.username === 'string') {
    telegramUser.username = user.username;
  }
  return telegramUser;
}
