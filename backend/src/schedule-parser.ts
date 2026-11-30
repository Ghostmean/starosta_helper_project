import { existsSync } from 'node:fs';
import * as XLSX from '@e965/xlsx';

export type WeekPattern = 'EVERY' | 'TOP' | 'BOTTOM';

export interface LessonTemplate {
  group_name: string;
  day_of_week: number;
  week_pattern: WeekPattern;
  starts_at: string;
  ends_at: string;
  subject: string;
  instructor_name: string | null;
  room: string | null;
}

export interface ParsedSchedule {
  group_name: string;
  sheet_name: string;
  lessons: LessonTemplate[];
}

export class ScheduleParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScheduleParseError';
  }
}

const weekdays: Record<string, number> = {
  ПОНЕДЕЛЬНИК: 1,
  ВТОРНИК: 2,
  СРЕДА: 3,
  ЧЕТВЕРГ: 4,
  ПЯТНИЦА: 5,
  СУББОТА: 6,
  ВОСКРЕСЕНЬЕ: 7,
};

const timeRange = /^\s*(\d{1,2})[.:](\d{2})\s*[-–—]\s*(\d{1,2})[.:](\d{2})\s*$/;
const slotRows = 4;

function text(value: unknown): string {
  return value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
}

function cellText(sheet: XLSX.WorkSheet, row: number, column: number): string {
  const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })];
  return text(cell?.w ?? cell?.v);
}

function normalizeGroupName(value: unknown): string {
  return text(value).toUpperCase().replace(/[–—−]/g, '-');
}

function sheetBounds(sheet: XLSX.WorkSheet): XLSX.Range | null {
  const reference = sheet['!ref'];
  return reference ? XLSX.utils.decode_range(reference) : null;
}

function findHeaderRow(sheet: XLSX.WorkSheet): number | null {
  const bounds = sheetBounds(sheet);
  if (!bounds) return null;

  for (let row = bounds.s.r; row <= bounds.e.r; row += 1) {
    if (cellText(sheet, row, 0).toUpperCase() === 'ДНИ' &&
        cellText(sheet, row, 1).toUpperCase() === 'ЧАСЫ') {
      return row;
    }
  }
  return null;
}

function groupColumns(
  sheet: XLSX.WorkSheet,
  headerRow: number,
  groupName?: string,
): number[] {
  const bounds = sheetBounds(sheet);
  if (!bounds) return [];

  const wantedGroup = groupName === undefined ? null : normalizeGroupName(groupName);
  const columns: number[] = [];
  for (let column = 2; column <= bounds.e.c; column += 1) {
    const header = cellText(sheet, headerRow, column);
    if (header && (wantedGroup === null || normalizeGroupName(header) === wantedGroup)) {
      columns.push(column);
    }
  }
  return columns;
}

function parseTimeRange(value: string, sheetName: string, rowNumber: number): [string, string] {
  const match = timeRange.exec(value);
  if (!match) {
    throw new ScheduleParseError(
      `Лист ${JSON.stringify(sheetName)}, строка ${rowNumber}: не удалось распознать время пары ${JSON.stringify(value)}.`,
    );
  }

  const [, startHourText, startMinuteText, endHourText, endMinuteText] = match;
  const startHour = Number(startHourText);
  const startMinute = Number(startMinuteText);
  const endHour = Number(endHourText);
  const endMinute = Number(endMinuteText);
  const startTotal = startHour * 60 + startMinute;
  const endTotal = endHour * 60 + endMinute;
  if (startHour > 23 || startMinute > 59 || endHour > 23 || endMinute > 59) {
    throw new ScheduleParseError(
      `Лист ${JSON.stringify(sheetName)}, строка ${rowNumber}: некорректное время пары ${JSON.stringify(value)}.`,
    );
  }
  if (endTotal <= startTotal) {
    throw new ScheduleParseError(
      `Лист ${JSON.stringify(sheetName)}, строка ${rowNumber}: время окончания пары должно быть позже времени начала.`,
    );
  }

  return [`${String(startHour).padStart(2, '0')}:${String(startMinute).padStart(2, '0')}:00`,
    `${String(endHour).padStart(2, '0')}:${String(endMinute).padStart(2, '0')}:00`];
}

function mergedRowSpan(sheet: XLSX.WorkSheet, row: number, column: number): number {
  const mergedRange = (sheet['!merges'] ?? []).find(
    (range) =>
      range.s.r <= row && row <= range.e.r &&
      range.s.c <= column && column <= range.e.c,
  );
  return mergedRange ? mergedRange.e.r - mergedRange.s.r + 1 : 1;
}

function weekPatterns(
  sheet: XLSX.WorkSheet,
  groupColumn: number,
  slotStart: number,
  subjectRows: number[],
  sheetName: string,
): WeekPattern[] {
  const offsets = subjectRows.map((row) => row - slotStart);
  if (subjectRows.length === 1) {
    const offset = offsets[0];
    if (offset === 0 && mergedRowSpan(sheet, subjectRows[0], groupColumn) === slotRows) {
      return ['EVERY'];
    }
    if (offset === 0) return ['TOP'];
    if (offset === 2) return ['BOTTOM'];
  } else if (subjectRows.length === 2 && offsets[0] === 0 && offsets[1] === 2) {
    return ['TOP', 'BOTTOM'];
  }

  const rows = subjectRows.map((row) => row + 1).join(', ');
  throw new ScheduleParseError(
    `Лист ${JSON.stringify(sheetName)}, строки ${rows}: неоднозначное расположение занятий группы внутри блока пары.`,
  );
}

export function parseSheet(
  sheet: XLSX.WorkSheet,
  sheetName: string,
  groupName: string,
): ParsedSchedule | null {
  const headerRow = findHeaderRow(sheet);
  if (headerRow === null) return null;

  const columns = groupColumns(sheet, headerRow, groupName);
  if (columns.length === 0) return null;
  if (columns.length > 1) {
    throw new ScheduleParseError(
      `На листе расписания группа ${JSON.stringify(groupName)} указана несколько раз.`,
    );
  }

  const groupColumn = columns[0];
  const bounds = sheetBounds(sheet);
  if (!bounds || groupColumn + 2 > bounds.e.c) {
    throw new ScheduleParseError(
      `На листе расписания у группы ${JSON.stringify(groupName)} не хватает столбцов для преподавателя и аудитории.`,
    );
  }

  let dayOfWeek: number | null = null;
  const slots: Array<{ row: number; startsAt: string; endsAt: string; day: number }> = [];
  for (let row = headerRow + 1; row <= bounds.e.r; row += 1) {
    const dayText = cellText(sheet, row, 0).toUpperCase();
    if (dayText) dayOfWeek = weekdays[dayText] ?? null;

    const timeText = cellText(sheet, row, 1);
    if (!timeText || !timeRange.test(timeText)) continue;
    if (dayOfWeek === null) {
      throw new ScheduleParseError(
        `Лист ${JSON.stringify(sheetName)}, строка ${row + 1}: перед временем пары не найден распознаваемый день недели.`,
      );
    }
    const [startsAt, endsAt] = parseTimeRange(timeText, sheetName, row + 1);
    slots.push({ row, startsAt, endsAt, day: dayOfWeek });
  }

  const lessons: LessonTemplate[] = [];
  for (const [slotIndex, slot] of slots.entries()) {
    const nextSlot = slots[slotIndex + 1]?.row ?? bounds.e.r + 1;
    const slotEnd = Math.min(slot.row + slotRows, nextSlot);
    const subjectRows: number[] = [];
    for (let row = slot.row; row < slotEnd; row += 1) {
      if (cellText(sheet, row, groupColumn)) subjectRows.push(row);
    }
    if (subjectRows.length === 0) continue;

    const patterns = weekPatterns(sheet, groupColumn, slot.row, subjectRows, sheetName);
    for (const [index, row] of subjectRows.entries()) {
      lessons.push({
        group_name: cellText(sheet, headerRow, groupColumn),
        day_of_week: slot.day,
        week_pattern: patterns[index],
        starts_at: slot.startsAt,
        ends_at: slot.endsAt,
        subject: cellText(sheet, row, groupColumn),
        instructor_name: cellText(sheet, row, groupColumn + 1) || null,
        room: cellText(sheet, row, groupColumn + 2) || null,
      });
    }
  }

  return {
    group_name: cellText(sheet, headerRow, groupColumn),
    sheet_name: sheetName,
    lessons,
  };
}

function openWorkbook(filePath: string): XLSX.WorkBook {
  if (!filePath.toLowerCase().endsWith('.xls')) {
    throw new ScheduleParseError('Поддерживается только формат Excel .xls.');
  }
  if (!existsSync(filePath)) {
    throw new ScheduleParseError(`Файл расписания не найден: ${filePath}`);
  }

  try {
    return XLSX.readFile(filePath, { cellText: true, cellDates: false });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ScheduleParseError(`Не удалось открыть Excel-файл: ${reason}`);
  }
}

export function listCourseGroups(filePath: string): Record<string, string[]> {
  const workbook = openWorkbook(filePath);
  const courses: Record<string, string[]> = {};
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const headerRow = findHeaderRow(sheet);
    if (headerRow === null) continue;
    const groups = groupColumns(sheet, headerRow).map((column) =>
      cellText(sheet, headerRow, column),
    );
    if (groups.length) courses[sheetName] = groups;
  }
  return courses;
}

export function parseCourseGroup(
  filePath: string,
  courseName: string,
  groupName: string,
): ParsedSchedule {
  const workbook = openWorkbook(filePath);
  const sheet = workbook.Sheets[courseName];
  if (!sheet) {
    throw new ScheduleParseError(`Лист курса ${JSON.stringify(courseName)} не найден.`);
  }
  const schedule = parseSheet(sheet, courseName, groupName);
  if (!schedule) {
    throw new ScheduleParseError(
      `Группа ${JSON.stringify(groupName)} не найдена на листе ${JSON.stringify(courseName)}.`,
    );
  }
  return schedule;
}
