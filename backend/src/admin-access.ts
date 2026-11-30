import { ServiceUnavailableException } from '@nestjs/common';

export function configuredAdminIds(): Set<string> {
  const rawIds = process.env.ADMIN_TELEGRAM_IDS?.trim();
  if (!rawIds) return new Set();

  const ids = rawIds.split(',').map((value) => value.trim());
  if (ids.some((id) => !/^\d{1,20}$/.test(id))) {
    throw new ServiceUnavailableException(
      'Некорректно настроен список ADMIN_TELEGRAM_IDS.',
    );
  }
  return new Set(ids);
}

export function isConfiguredAdmin(telegramUserId: string | number): boolean {
  return configuredAdminIds().has(String(telegramUserId));
}
