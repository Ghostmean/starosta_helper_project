import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Context, Markup, Telegraf } from 'telegraf';
import type { InlineKeyboardButton } from 'telegraf/types';
import {
  listCourseGroups,
  parseCourseGroup,
  ParsedSchedule,
  ScheduleParseError,
  WeekPattern,
} from '../schedule/schedule-parser';

interface ScheduleSelection {
  courseName?: string;
  groupName?: string;
  groupNames?: string[];
  step: 'course' | 'group' | 'day';
}

const weekdays: Record<number, string> = {
  1: 'Понедельник',
  2: 'Вторник',
  3: 'Среда',
  4: 'Четверг',
  5: 'Пятница',
  6: 'Суббота',
  7: 'Воскресенье',
};

const weekPatternLabels: Record<WeekPattern, string> = {
  EVERY: 'каждую неделю',
  TOP: 'верхняя неделя',
  BOTTOM: 'нижняя неделя',
};

function keyboard(
  rows: InlineKeyboardButton[][],
): ReturnType<typeof Markup.inlineKeyboard> {
  return Markup.inlineKeyboard(rows);
}

function courseKeyboard(courseNames: string[]): ReturnType<typeof keyboard> {
  return keyboard(
    courseNames.map((name, index) => [{ text: name, callback_data: `course:${index}` }]),
  );
}

function groupKeyboard(groupNames: string[]): ReturnType<typeof keyboard> {
  const rows: InlineKeyboardButton[][] = [];
  for (let start = 0; start < groupNames.length; start += 2) {
    rows.push(
      groupNames.slice(start, start + 2).map((name, offset) => ({
        text: name,
        callback_data: `group:${start + offset}`,
      })),
    );
  }
  rows.push([{ text: 'К выбору курса', callback_data: 'back:courses' }]);
  return keyboard(rows);
}

function dayKeyboard(): ReturnType<typeof keyboard> {
  const days = Object.entries(weekdays).map(([day, name]) => ({
    text: name,
    callback_data: `day:${day}`,
  }));
  const rows: InlineKeyboardButton[][] = [];
  for (let start = 0; start < days.length; start += 2) {
    rows.push(days.slice(start, start + 2));
  }
  rows.push([{ text: 'К выбору группы', callback_data: 'back:groups' }]);
  return keyboard(rows);
}

export function formatDaySchedule(schedule: ParsedSchedule, dayOfWeek: number): string {
  const lessons = schedule.lessons
    .filter((lesson) => lesson.day_of_week === dayOfWeek)
    .sort((left, right) => left.starts_at.localeCompare(right.starts_at));
  const lines = [`${schedule.group_name} — ${weekdays[dayOfWeek]}`];
  if (!lessons.length) return [...lines, '', 'Пар нет.'].join('\n');

  for (const lesson of lessons) {
    const startsAt = lesson.starts_at.slice(0, 5);
    const endsAt = lesson.ends_at.slice(0, 5);
    const details = [
      `${startsAt}–${endsAt} (${weekPatternLabels[lesson.week_pattern]})`,
      lesson.subject,
    ];
    if (lesson.instructor_name) details.push(`Преподаватель: ${lesson.instructor_name}`);
    if (lesson.room) details.push(`Аудитория: ${lesson.room}`);
    lines.push('', ...details);
  }
  return lines.join('\n');
}

@Injectable()
export class TelegramBotService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramBotService.name);
  private readonly selections = new Map<string, ScheduleSelection>();
  private bot?: Telegraf;
  private courseNames: string[] = [];
  private courses: Record<string, string[]> = {};

  onModuleInit(): void {
    const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!token) return;

    const schedulePath = process.env.SCHEDULE_XLS_PATH?.trim();
    if (!schedulePath) {
      this.logger.error('Telegram bot is not started: SCHEDULE_XLS_PATH is not configured.');
      return;
    }

    try {
      this.courses = listCourseGroups(schedulePath);
    } catch (error) {
      if (!(error instanceof ScheduleParseError)) throw error;
      this.logger.error('Telegram bot could not load the configured schedule', error.stack);
      return;
    }
    this.courseNames = Object.keys(this.courses);
    if (!this.courseNames.length) {
      this.logger.error('Telegram bot is not started: no course sheets or groups were found.');
      return;
    }

    this.bot = new Telegraf(token);
    this.registerHandlers(this.bot, schedulePath);
    const webappUrl = process.env.TELEGRAM_WEBAPP_URL?.trim();
    if (webappUrl) {
      void this.bot.telegram.setChatMenuButton({
        menuButton: {
          type: 'web_app',
          text: 'Открыть приложение',
          web_app: { url: webappUrl },
        },
      }).catch((error: unknown) => {
        this.logger.error('Could not configure Telegram Mini App menu button', error);
      });
    }

    void this.bot.launch().catch((error: unknown) => {
      this.logger.error('Telegram bot stopped unexpectedly', error);
      process.exitCode = 1;
    });
  }

  onModuleDestroy(): void {
    this.bot?.stop('NestJS application shutting down');
  }

  private registerHandlers(bot: Telegraf, schedulePath: string): void {
    bot.start(async (ctx) => {
      this.clearSelection(ctx);
      const webappUrl = process.env.TELEGRAM_WEBAPP_URL?.trim();
      if (webappUrl) {
        await ctx.reply(
          'Откройте тестовое расписание группы в Mini App или выберите другую группу командой /schedule.',
          Markup.inlineKeyboard([[
            Markup.button.webApp('Открыть Mini App', webappUrl),
          ]]),
        );
        return;
      }
      await this.showCourseSelection(ctx);
    });

    bot.command('myid', async (ctx) => {
      if (ctx.chat.type !== 'private') {
        await ctx.reply('Отправьте /myid боту в личном чате, чтобы узнать свой Telegram ID.');
        return;
      }
      await ctx.reply(`Ваш Telegram ID: ${ctx.from.id}`);
    });

    bot.command('schedule', async (ctx) => {
      this.clearSelection(ctx);
      await this.showCourseSelection(ctx);
    });

    bot.command('cancel', async (ctx) => {
      this.clearSelection(ctx);
      await ctx.reply('Выбор расписания отменён. Нажмите /schedule, чтобы начать снова.');
    });

    bot.action(/^course:(\d+)$/, async (ctx) => {
      const index = Number(ctx.match[1]);
      const courseName = this.courseNames[index];
      if (!courseName) {
        await ctx.answerCbQuery('Курс не найден. Начните выбор заново.', { show_alert: true });
        this.clearSelection(ctx);
        return;
      }

      const groupNames = this.courses[courseName];
      this.setSelection(ctx, { courseName, groupNames, step: 'group' });
      await ctx.answerCbQuery();
      await ctx.reply(`Курс: ${courseName}\nВыберите группу:`, groupKeyboard(groupNames));
    });

    bot.action('back:courses', async (ctx) => {
      this.setSelection(ctx, { step: 'course' });
      await ctx.answerCbQuery();
      await ctx.reply('Выберите курс:', courseKeyboard(this.courseNames));
    });

    bot.action(/^group:(\d+)$/, async (ctx) => {
      const selection = this.getSelection(ctx);
      const groupName = selection?.groupNames?.[Number(ctx.match[1])];
      if (!selection || selection.step !== 'group' || !groupName) {
        await this.rejectStaleSelection(ctx);
        return;
      }

      this.setSelection(ctx, { ...selection, groupName, step: 'day' });
      await ctx.answerCbQuery();
      await ctx.reply(`Группа: ${groupName}\nВыберите день недели:`, dayKeyboard());
    });

    bot.action('back:groups', async (ctx) => {
      const selection = this.getSelection(ctx);
      if (!selection?.courseName || !selection.groupNames) {
        await this.rejectStaleSelection(ctx);
        return;
      }
      this.setSelection(ctx, { ...selection, step: 'group' });
      await ctx.answerCbQuery();
      await ctx.reply(
        `Курс: ${selection.courseName}\nВыберите группу:`,
        groupKeyboard(selection.groupNames),
      );
    });

    bot.action(/^day:(\d+)$/, async (ctx) => {
      const selection = this.getSelection(ctx);
      const dayOfWeek = Number(ctx.match[1]);
      if (
        !selection?.courseName ||
        !selection.groupName ||
        selection.step !== 'day' ||
        !weekdays[dayOfWeek]
      ) {
        await this.rejectStaleSelection(ctx);
        return;
      }

      let schedule: ParsedSchedule;
      try {
        schedule = parseCourseGroup(schedulePath, selection.courseName, selection.groupName);
      } catch (error) {
        if (!(error instanceof ScheduleParseError)) throw error;
        await ctx.answerCbQuery('Не удалось прочитать расписание.', { show_alert: true });
        await ctx.reply(`Ошибка при чтении расписания: ${error.message}`);
        this.clearSelection(ctx);
        return;
      }

      await ctx.answerCbQuery();
      await ctx.reply(formatDaySchedule(schedule, dayOfWeek));
      await ctx.reply(
        'Выберите другой день или вернитесь к выбору группы:',
        dayKeyboard(),
      );
      this.setSelection(ctx, { ...selection, step: 'day' });
    });

    bot.on('callback_query', async (ctx) => {
      await ctx.answerCbQuery('Запустите выбор расписания командой /schedule.');
    });

    bot.catch((error: unknown) => {
      this.logger.error('Telegram bot handler failed', error);
    });
  }

  private async showCourseSelection(ctx: Context): Promise<void> {
    this.setSelection(ctx, { step: 'course' });
    await ctx.reply('Выберите курс:', courseKeyboard(this.courseNames));
  }

  private getSelection(ctx: Context): ScheduleSelection | undefined {
    const key = this.selectionKey(ctx);
    return key === undefined ? undefined : this.selections.get(key);
  }

  private setSelection(ctx: Context, selection: ScheduleSelection): void {
    const key = this.selectionKey(ctx);
    if (key === undefined) throw new Error('Telegram update has no user or chat ID.');
    this.selections.set(key, selection);
  }

  private clearSelection(ctx: Context): void {
    const key = this.selectionKey(ctx);
    if (key !== undefined) this.selections.delete(key);
  }

  private selectionKey(ctx: Context): string | undefined {
    const userId = ctx.from?.id;
    const chatId = ctx.chat?.id;
    return userId === undefined || chatId === undefined
      ? undefined
      : `${chatId}:${userId}`;
  }

  private async rejectStaleSelection(ctx: Context): Promise<void> {
    await ctx.answerCbQuery('Выбор устарел. Нажмите /schedule и начните заново.', {
      show_alert: true,
    });
    this.clearSelection(ctx);
  }
}
