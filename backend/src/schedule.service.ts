import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import {
  listCourseGroups,
  parseCourseGroup,
  ScheduleParseError,
  WeekPattern,
} from './schedule-parser';

export interface LessonResponse {
  day_of_week: number;
  starts_at: string;
  ends_at: string;
  week_pattern: WeekPattern;
  subject: string;
  instructor_name: string | null;
  room: string | null;
}

export interface ScheduleResponse {
  course_name: string;
  group_name: string;
  weekdays: Record<number, string>;
  lessons: LessonResponse[];
}

export interface ScheduleGroup {
  course_name: string;
  group_name: string;
}

export interface TeacherLessonResponse extends LessonResponse {
  course_name: string;
  group_name: string;
}

export interface TeacherScheduleResponse {
  instructor_name: string;
  weekdays: Record<number, string>;
  lessons: TeacherLessonResponse[];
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

@Injectable()
export class ScheduleService {
  private readonly logger = new Logger(ScheduleService.name);

  getGroups(): ScheduleGroup[] {
    const schedulePath = process.env.SCHEDULE_XLS_PATH?.trim();
    if (!schedulePath) {
      throw new ServiceUnavailableException('Путь к файлу расписания не настроен.');
    }

    try {
      return Object.entries(listCourseGroups(schedulePath)).flatMap(
        ([courseName, groupNames]) =>
          groupNames.map((groupName) => ({
            course_name: courseName,
            group_name: groupName,
          })),
      );
    } catch (error) {
      if (!(error instanceof ScheduleParseError)) throw error;
      this.logger.error('Could not list schedule groups', error.stack);
      throw new ServiceUnavailableException(
        'Список групп временно недоступен. Проверьте файл расписания.',
      );
    }
  }

  getInstructors(): string[] {
    const schedulePath = process.env.SCHEDULE_XLS_PATH?.trim();
    if (!schedulePath) {
      throw new ServiceUnavailableException('Путь к файлу расписания не настроен.');
    }

    try {
      const instructors = new Set<string>();
      for (const [courseName, groupNames] of Object.entries(listCourseGroups(schedulePath))) {
        for (const groupName of groupNames) {
          const schedule = parseCourseGroup(schedulePath, courseName, groupName);
          for (const lesson of schedule.lessons) {
            if (lesson.instructor_name?.trim()) instructors.add(lesson.instructor_name.trim());
          }
        }
      }
      return [...instructors].sort((left, right) => left.localeCompare(right, 'ru'));
    } catch (error) {
      if (!(error instanceof ScheduleParseError)) throw error;
      this.logger.error('Could not list schedule instructors', error.stack);
      throw new ServiceUnavailableException(
        'Список преподавателей временно недоступен. Проверьте файл расписания.',
      );
    }
  }

  getTeacherSchedule(instructorName: string): TeacherScheduleResponse {
    const schedulePath = process.env.SCHEDULE_XLS_PATH?.trim();
    if (!schedulePath) {
      throw new ServiceUnavailableException('Путь к файлу расписания не настроен.');
    }

    const wantedName = instructorName.trim().replace(/\s+/g, ' ').toLocaleUpperCase('ru');
    try {
      const lessons: TeacherLessonResponse[] = [];
      for (const [courseName, groupNames] of Object.entries(listCourseGroups(schedulePath))) {
        for (const groupName of groupNames) {
          const schedule = parseCourseGroup(schedulePath, courseName, groupName);
          for (const lesson of schedule.lessons) {
            const name = lesson.instructor_name?.trim().replace(/\s+/g, ' ').toLocaleUpperCase('ru');
            if (name !== wantedName) continue;
            lessons.push({
              ...lesson,
              course_name: schedule.sheet_name,
              group_name: schedule.group_name,
            });
          }
        }
      }
      return {
        instructor_name: instructorName,
        weekdays,
        lessons: lessons.sort(
          (left, right) =>
            left.day_of_week - right.day_of_week ||
            left.starts_at.localeCompare(right.starts_at) ||
            left.group_name.localeCompare(right.group_name, 'ru'),
        ),
      };
    } catch (error) {
      if (!(error instanceof ScheduleParseError)) throw error;
      this.logger.error('Could not load teacher schedule', error.stack);
      throw new ServiceUnavailableException(
        'Расписание преподавателя временно недоступно. Проверьте файл расписания.',
      );
    }
  }

  getSchedule(courseName?: string, groupName?: string): ScheduleResponse {
    const schedulePath = process.env.SCHEDULE_XLS_PATH?.trim();
    if (!schedulePath) {
      throw new ServiceUnavailableException('Путь к файлу расписания не настроен.');
    }

    const resolvedCourseName =
      courseName?.trim() || process.env.MINI_APP_COURSE?.trim() || '3 курс';
    const resolvedGroupName =
      groupName?.trim() || process.env.MINI_APP_GROUP?.trim() || '02371-ДБ';
    try {
      const schedule = parseCourseGroup(
        schedulePath,
        resolvedCourseName,
        resolvedGroupName,
      );
      return {
        course_name: schedule.sheet_name,
        group_name: schedule.group_name,
        weekdays,
        lessons: schedule.lessons,
      };
    } catch (error) {
      if (!(error instanceof ScheduleParseError)) throw error;
      this.logger.error('Could not load configured schedule', error.stack);
      throw new ServiceUnavailableException(
        'Расписание временно недоступно. Проверьте файл и настройки тестовой группы.',
      );
    }
  }
}
