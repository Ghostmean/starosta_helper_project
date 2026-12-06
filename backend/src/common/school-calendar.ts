import { ServiceUnavailableException } from '@nestjs/common';

export type SchoolWeekType = 'TOP' | 'BOTTOM';

export function isSchoolWeekType(value: unknown): value is SchoolWeekType {
  return value === 'TOP' || value === 'BOTTOM';
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function isoWeekday(date: string): number {
  if (!isIsoDate(date)) throw new Error('Invalid ISO calendar date.');
  const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function localSchoolDate(now = new Date()): string {
  const timeZone = process.env.APP_TIMEZONE?.trim() || 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    throw new ServiceUnavailableException('Некорректно настроен часовой пояс APP_TIMEZONE.');
  }
}

export function localSchoolTime(now = new Date()): string {
  const timeZone = process.env.APP_TIMEZONE?.trim() || 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.hour}:${values.minute}:00`;
  } catch {
    throw new ServiceUnavailableException('Некорректно настроен часовой пояс APP_TIMEZONE.');
  }
}

export function addIsoDays(date: string, days: number): string {
  if (!isIsoDate(date) || !Number.isInteger(days)) {
    throw new Error('Invalid ISO calendar date or day offset.');
  }
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
