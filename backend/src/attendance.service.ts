import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ResultSetHeader, RowDataPacket } from 'mysql2';
import { isConfiguredAdmin } from './admin-access';
import { AuthService, StudentProfile } from './auth.service';
import { DatabaseService } from './database.service';
import {
  isoWeekday,
  localSchoolDate,
  localSchoolTime,
  SchoolWeekType,
} from './school-calendar';
import { LessonResponse, ScheduleService } from './schedule.service';

export type StudentMark = 'PRESENT' | 'LATE' | 'ABSENT';
export type AbsenceReason = 'ILLNESS' | 'OTHER';
export type ReviewedMark = 'EXCUSED' | 'UNEXCUSED';

export interface TodayAttendanceLesson extends LessonResponse {
  instance_id: string;
  attendance_id: string | null;
  student_mark: StudentMark | null;
  absence_reason: AbsenceReason | null;
  reviewed_mark: ReviewedMark | null;
  marked_by_representative: boolean;
}

export interface TodayAttendance {
  date: string;
  current_time: string;
  week_type: SchoolWeekType;
  lessons: TodayAttendanceLesson[];
}

export interface ReviewQueueItem {
  attendance_id: string;
  full_name: string;
  course_name: string;
  group_name: string;
  lesson_date: string;
  starts_at: string;
  ends_at: string;
  subject: string;
  student_mark: StudentMark;
  absence_reason: AbsenceReason | null;
}

export interface GroupRosterStudent {
  student_id: string;
  full_name: string;
  roles: Array<'STAROSTA' | 'DEPUTY'>;
}

export interface GroupRoster {
  course_name: string;
  group_name: string;
  students: GroupRosterStudent[];
}

export interface ManagedAttendanceStudent extends GroupRosterStudent {
  student_mark: StudentMark | null;
  marked_by_representative: boolean;
}

export interface ManagedAttendanceLesson extends LessonResponse {
  instance_id: string;
  students: ManagedAttendanceStudent[];
}

export interface AttendanceRegister {
  date: string;
  current_date: string;
  semester_start: string;
  week_type: SchoolWeekType;
  course_name: string;
  group_name: string;
  lessons: ManagedAttendanceLesson[];
}

interface StudentIdentity extends RowDataPacket {
  student_id: string;
  group_id: string;
}

interface AttendanceRow extends RowDataPacket {
  attendance_id: string;
  lesson_instance_id: string;
  student_mark: StudentMark;
  absence_reason: AbsenceReason | null;
  reviewed_mark: ReviewedMark | null;
  marked_by_user_id: string | null;
}

interface SemesterRow extends RowDataPacket {
  semester_start: string;
  semester_end: string;
  week_type: SchoolWeekType | null;
}

interface RegisterStudentRow extends RowDataPacket {
  student_id: string;
  full_name: string;
  roles: string | null;
}

interface RegisterAttendanceRow extends RowDataPacket {
  lesson_instance_id: string;
  student_id: string;
  student_mark: StudentMark;
  marked_by_user_id: string | null;
}

function isStudentProfile(profile: StudentProfile): boolean {
  return profile.role === 'STUDENT';
}

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(ScheduleService) private readonly scheduleService: ScheduleService,
  ) {}

  async getToday(appUserId: string): Promise<TodayAttendance> {
    const profile = await this.authService.getProfile(appUserId);
    if (!isStudentProfile(profile)) {
      throw new ForbiddenException('Отмечать посещаемость могут только студенты.');
    }

    const date = localSchoolDate();
    const currentTime = localSchoolTime();
    const [calendarRows] = await this.database.getPool().execute<RowDataPacket[]>(
      `SELECT swc.week_type
       FROM semester_week_calendar swc
       JOIN semesters sem ON sem.id = swc.semester_id
       WHERE swc.calendar_date = ?
         AND sem.starts_on <= ?
         AND sem.ends_on >= ?
       ORDER BY sem.starts_on DESC
       LIMIT 1`,
      [date, date, date],
    );
    const weekType = calendarRows[0]?.week_type as SchoolWeekType | undefined;
    if (weekType !== 'TOP' && weekType !== 'BOTTOM') {
      throw new ServiceUnavailableException(
        'Календарь учебных недель ещё не настроен администратором.',
      );
    }

    const weekday = isoWeekday(date);
    const schedule = this.scheduleService.getSchedule(
      profile.course_name,
      profile.group_name,
    );
    const lessons = schedule.lessons.filter(
      (lesson) =>
        lesson.day_of_week === weekday &&
        (lesson.week_pattern === 'EVERY' || lesson.week_pattern === weekType),
    );
    const identity = await this.getStudentIdentity(appUserId, profile);
    const instances = await this.ensureLessonInstances(
      date,
      identity.group_id,
      lessons,
    );

    if (instances.length === 0) {
      return { date, current_time: currentTime, week_type: weekType, lessons: [] };
    }
    const placeholders = instances.map(() => '?').join(', ');
    const [attendanceRows] = await this.database.getPool().execute<AttendanceRow[]>(
      `SELECT id AS attendance_id, lesson_instance_id, student_mark,
              absence_reason, reviewed_mark, marked_by_user_id
       FROM attendance
       WHERE student_id = ?
         AND lesson_instance_id IN (${placeholders})`,
      [identity.student_id, ...instances.map(({ instance_id }) => instance_id)],
    );
    const attendanceByInstance = new Map(
      attendanceRows.map((row) => [String(row.lesson_instance_id), row]),
    );

    return {
      date,
      current_time: currentTime,
      week_type: weekType,
      lessons: instances.map(({ instance_id, lesson }) => {
        const attendance = attendanceByInstance.get(instance_id);
        return {
          ...lesson,
          instance_id,
          attendance_id: attendance ? String(attendance.attendance_id) : null,
          student_mark: attendance?.student_mark ?? null,
          absence_reason: attendance?.absence_reason ?? null,
          reviewed_mark: attendance?.reviewed_mark ?? null,
          marked_by_representative: attendance?.marked_by_user_id != null,
        };
      }),
    };
  }

  async mark(
    appUserId: string,
    instanceId: string,
    studentMark: StudentMark,
    absenceReason: AbsenceReason | null,
  ): Promise<void> {
    if (!/^\d+$/.test(instanceId)) {
      throw new BadRequestException('Некорректный идентификатор занятия.');
    }
    if (
      (studentMark === 'ABSENT' && !absenceReason) ||
      (studentMark !== 'ABSENT' && absenceReason !== null)
    ) {
      throw new BadRequestException(
        'Укажите причину отсутствия только для отметки «Отсутствовал».',
      );
    }

    const today = await this.getToday(appUserId);
    if (!today.lessons.some((lesson) => lesson.instance_id === instanceId)) {
      throw new BadRequestException('Это занятие не входит в расписание вашей группы на сегодня.');
    }
    const lesson = today.lessons.find((item) => item.instance_id === instanceId);
    if (lesson && localSchoolTime() < lesson.starts_at) {
      throw new BadRequestException('Отметить посещаемость можно после начала занятия.');
    }
    const profile = await this.authService.getProfile(appUserId);
    const identity = await this.getStudentIdentity(appUserId, profile);
    const [result] = await this.database.getPool().execute<ResultSetHeader>(
      `INSERT INTO attendance
         (lesson_instance_id, student_id, student_mark, absence_reason)
       SELECT li.id, ?, ?, ?
       FROM lesson_instances li
       JOIN lesson_instance_groups lig ON lig.lesson_instance_id = li.id
       WHERE li.id = ?
         AND li.lesson_date = ?
         AND li.status = 'SCHEDULED'
         AND lig.group_id = ?
         AND EXISTS (
           SELECT 1
           FROM group_memberships representative_membership
           JOIN group_roles representative_role
             ON representative_role.membership_id = representative_membership.id
           JOIN students representative
             ON representative.id = representative_membership.student_id
           WHERE representative.app_user_id = ?
             AND representative_membership.group_id = ?
             AND representative_membership.starts_on <= ?
             AND (
               representative_membership.ends_on IS NULL
               OR representative_membership.ends_on >= ?
             )
             AND representative_role.role IN ('STAROSTA', 'DEPUTY')
             AND representative_role.starts_on <= ?
             AND (
               representative_role.ends_on IS NULL
               OR representative_role.ends_on >= ?
             )
         )
       ON DUPLICATE KEY UPDATE
         student_mark = IF(
           reviewed_mark IS NULL AND marked_by_user_id IS NULL,
           VALUES(student_mark),
           student_mark
         ),
         absence_reason = IF(
           reviewed_mark IS NULL AND marked_by_user_id IS NULL,
           VALUES(absence_reason),
           absence_reason
         ),
         submitted_at = IF(
           reviewed_mark IS NULL AND marked_by_user_id IS NULL,
           UTC_TIMESTAMP(6),
           submitted_at
         )`,
      [
        identity.student_id,
        studentMark,
        absenceReason,
        instanceId,
        today.date,
        identity.group_id,
      ],
    );
    if (result.affectedRows === 0) {
      throw new ConflictException('Отметка по этому занятию уже проверена или недоступна.');
    }
  }

  async getReviewQueue(appUserId: string): Promise<ReviewQueueItem[]> {
    const isAdmin = await this.isAdministrator(appUserId);
    let groupFilter = '';
    const parameters: string[] = [];
    if (!isAdmin) {
      const profile = await this.authService.getProfile(appUserId);
      if (!isStudentProfile(profile)) return [];
      groupFilter = `AND EXISTS (
        SELECT 1
        FROM group_memberships reviewer_membership
        JOIN group_roles reviewer_role
          ON reviewer_role.membership_id = reviewer_membership.id
        JOIN students reviewer_student
          ON reviewer_student.id = reviewer_membership.student_id
        WHERE reviewer_student.app_user_id = ?
          AND reviewer_membership.group_id = lig.group_id
          AND reviewer_role.role IN ('STAROSTA', 'DEPUTY')
          AND reviewer_role.starts_on <= ?
          AND (reviewer_role.ends_on IS NULL OR reviewer_role.ends_on >= ?)
          AND reviewer_membership.starts_on <= ?
          AND (reviewer_membership.ends_on IS NULL OR reviewer_membership.ends_on >= ?)
      )`;
      const currentDate = localSchoolDate();
      parameters.push(appUserId, currentDate, currentDate, currentDate, currentDate);
    }

    const [rows] = await this.database.getPool().execute<RowDataPacket[]>(
      `SELECT a.id AS attendance_id, s.full_name, sg.course_name, sg.name AS group_name,
              li.lesson_date, li.starts_at, li.ends_at, li.subject,
              a.student_mark, a.absence_reason
       FROM attendance a
       JOIN students s ON s.id = a.student_id
       JOIN lesson_instances li ON li.id = a.lesson_instance_id
       JOIN lesson_instance_groups lig ON lig.lesson_instance_id = li.id
       JOIN study_groups sg ON sg.id = lig.group_id
       WHERE a.student_mark = 'ABSENT'
         AND a.reviewed_mark IS NULL
         AND a.marked_by_user_id IS NULL
         ${groupFilter}
       ORDER BY li.lesson_date, li.starts_at, sg.course_name, sg.name, s.full_name`,
      parameters,
    );
    return rows.map((row) => ({
      attendance_id: String(row.attendance_id),
      full_name: String(row.full_name),
      course_name: String(row.course_name),
      group_name: String(row.group_name),
      lesson_date: String(row.lesson_date),
      starts_at: String(row.starts_at),
      ends_at: String(row.ends_at),
      subject: String(row.subject),
      student_mark: row.student_mark as StudentMark,
      absence_reason: row.absence_reason as AbsenceReason | null,
    }));
  }

  async getGroupRoster(appUserId: string): Promise<GroupRoster> {
    const { profile, identity } = await this.getRepresentativeContext(appUserId);
    const currentDate = localSchoolDate();
    const [rows] = await this.database.getPool().execute<RowDataPacket[]>(
      `SELECT s.id AS student_id, s.full_name,
              GROUP_CONCAT(DISTINCT gr.role ORDER BY gr.role SEPARATOR ',') AS roles
       FROM group_memberships gm
       JOIN students s ON s.id = gm.student_id
       LEFT JOIN group_roles gr
         ON gr.membership_id = gm.id
        AND gr.starts_on <= ?
        AND (gr.ends_on IS NULL OR gr.ends_on >= ?)
       WHERE gm.group_id = ?
         AND gm.starts_on <= ?
         AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
       GROUP BY s.id, s.full_name
       ORDER BY s.full_name`,
      [
        currentDate,
        currentDate,
        identity.group_id,
        currentDate,
        currentDate,
      ],
    );

    return {
      course_name: profile.course_name,
      group_name: profile.group_name,
      students: rows.map((row) => {
        const roles = typeof row.roles === 'string' ? row.roles.split(',') : [];
        return {
          student_id: String(row.student_id),
          full_name: String(row.full_name),
          roles: roles.filter(
            (role): role is 'STAROSTA' | 'DEPUTY' =>
              role === 'STAROSTA' || role === 'DEPUTY',
          ),
        };
      }),
    };
  }

  async getAttendanceRegister(
    appUserId: string,
    requestedDate?: string,
  ): Promise<AttendanceRegister> {
    const { profile, identity } = await this.getRepresentativeContext(appUserId);
    const currentDate = localSchoolDate();
    const date = requestedDate ?? currentDate;
    return this.buildAttendanceRegister(profile, identity, date, currentDate);
  }

  async markGroupAttendance(
    appUserId: string,
    instanceId: string,
    studentId: string,
    date: string,
    studentMark: StudentMark,
  ): Promise<void> {
    if (!/^\d+$/.test(instanceId) || !/^\d+$/.test(studentId)) {
      throw new BadRequestException('Некорректный идентификатор занятия или студента.');
    }

    const { profile, identity } = await this.getRepresentativeContext(appUserId);
    const currentDate = localSchoolDate();
    const register = await this.buildAttendanceRegister(
      profile,
      identity,
      date,
      currentDate,
    );
    const lesson = register.lessons.find((item) => item.instance_id === instanceId);
    if (!lesson || !lesson.students.some((student) => student.student_id === studentId)) {
      throw new NotFoundException('Занятие или студент не входит в вашу группу на выбранную дату.');
    }
    if (date === currentDate && localSchoolTime() < lesson.starts_at) {
      throw new BadRequestException('Отметить посещаемость можно после начала занятия.');
    }

    const [result] = await this.database.getPool().execute<ResultSetHeader>(
      `INSERT INTO attendance
         (lesson_instance_id, student_id, student_mark, absence_reason, marked_by_user_id)
       SELECT li.id, ?, ?, NULL, ?
       FROM lesson_instances li
       JOIN lesson_instance_groups lig ON lig.lesson_instance_id = li.id
       JOIN group_memberships gm
         ON gm.group_id = lig.group_id
        AND gm.student_id = ?
        AND gm.starts_on <= li.lesson_date
        AND (gm.ends_on IS NULL OR gm.ends_on >= li.lesson_date)
       WHERE li.id = ?
         AND li.lesson_date = ?
         AND li.status = 'SCHEDULED'
         AND lig.group_id = ?
       ON DUPLICATE KEY UPDATE
         student_mark = VALUES(student_mark),
         absence_reason = NULL,
         marked_by_user_id = VALUES(marked_by_user_id),
         submitted_at = UTC_TIMESTAMP(6),
         reviewed_mark = NULL,
         reviewed_by_user_id = NULL,
         reviewed_at = NULL`,
      [
        studentId,
        studentMark,
        appUserId,
        studentId,
        instanceId,
        date,
        identity.group_id,
        appUserId,
        identity.group_id,
        currentDate,
        currentDate,
        currentDate,
        currentDate,
      ],
    );
    if (result.affectedRows === 0) {
      throw new ConflictException('Не удалось сохранить отметку. Обновите журнал и попробуйте снова.');
    }
  }

  async review(
    appUserId: string,
    attendanceId: string,
    reviewedMark: ReviewedMark,
  ): Promise<void> {
    if (!/^\d+$/.test(attendanceId)) {
      throw new BadRequestException('Некорректный идентификатор отметки.');
    }
    if (!(await this.isAdministrator(appUserId))) {
      const profile = await this.authService.getProfile(appUserId);
      if (!isStudentProfile(profile)) {
        throw new ForbiddenException('Проверять отметки могут староста и заместитель.');
      }
      const currentDate = localSchoolDate();
      const [permissions] = await this.database.getPool().execute<RowDataPacket[]>(
        `SELECT a.id
         FROM attendance a
         JOIN lesson_instances li ON li.id = a.lesson_instance_id
         JOIN lesson_instance_groups lig ON lig.lesson_instance_id = li.id
         JOIN group_memberships gm ON gm.group_id = lig.group_id
         JOIN group_roles gr
           ON gr.membership_id = gm.id
          AND gr.role IN ('STAROSTA', 'DEPUTY')
         JOIN students reviewer ON reviewer.id = gm.student_id
         WHERE a.id = ?
           AND a.student_mark = 'ABSENT'
           AND a.reviewed_mark IS NULL
           AND a.marked_by_user_id IS NULL
           AND reviewer.app_user_id = ?
           AND reviewer.id <> a.student_id
           AND gr.starts_on <= ?
           AND (gr.ends_on IS NULL OR gr.ends_on >= ?)
           AND gm.starts_on <= ?
           AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
         LIMIT 1`,
        [
          attendanceId,
          appUserId,
          currentDate,
          currentDate,
          currentDate,
          currentDate,
        ],
      );
      if (!permissions.length) {
        throw new ForbiddenException('Проверять эту отметку может только староста её группы.');
      }
    }

    const [result] = await this.database.getPool().execute<ResultSetHeader>(
      `UPDATE attendance
       SET reviewed_mark = ?,
           reviewed_by_user_id = ?,
           reviewed_at = UTC_TIMESTAMP(6)
       WHERE id = ?
         AND student_mark = 'ABSENT'
         AND marked_by_user_id IS NULL
         AND reviewed_mark IS NULL`,
      [reviewedMark, appUserId, attendanceId],
    );
    if (result.affectedRows !== 1) {
      throw new ConflictException('Отметка уже проверена или не найдена.');
    }
  }

  private async getStudentIdentity(
    appUserId: string,
    profile: StudentProfile,
  ): Promise<StudentIdentity> {
    const currentDate = localSchoolDate();
    const [rows] = await this.database.getPool().execute<StudentIdentity[]>(
      `SELECT s.id AS student_id, sg.id AS group_id
       FROM students s
       JOIN group_memberships gm ON gm.student_id = s.id
       JOIN study_groups sg ON sg.id = gm.group_id
       WHERE s.app_user_id = ?
         AND sg.course_name = ?
         AND sg.name = ?
         AND gm.starts_on <= ?
         AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
       ORDER BY gm.starts_on DESC, gm.id DESC
       LIMIT 1`,
      [
        appUserId,
        profile.course_name,
        profile.group_name,
        currentDate,
        currentDate,
      ],
    );
    if (!rows[0]) throw new NotFoundException('Активная группа студента не найдена.');
    return rows[0];
  }

  private async getRepresentativeContext(
    appUserId: string,
  ): Promise<{ profile: StudentProfile; identity: StudentIdentity }> {
    const profile = await this.authService.getProfile(appUserId);
    if (!isStudentProfile(profile)) {
      throw new ForbiddenException('Функция доступна старосте и заместителю.');
    }

    const identity = await this.getStudentIdentity(appUserId, profile);
    const currentDate = localSchoolDate();
    const [roleRows] = await this.database.getPool().execute<RowDataPacket[]>(
      `SELECT gr.id
       FROM group_memberships gm
       JOIN group_roles gr ON gr.membership_id = gm.id
       WHERE gm.student_id = ?
         AND gm.group_id = ?
         AND gm.starts_on <= ?
         AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
         AND gr.role IN ('STAROSTA', 'DEPUTY')
         AND gr.starts_on <= ?
         AND (gr.ends_on IS NULL OR gr.ends_on >= ?)
       LIMIT 1`,
      [
        identity.student_id,
        identity.group_id,
        currentDate,
        currentDate,
        currentDate,
        currentDate,
      ],
    );
    if (!roleRows.length) {
      throw new ForbiddenException('Функция доступна только старосте и заместителю.');
    }

    return { profile, identity };
  }

  private async buildAttendanceRegister(
    profile: StudentProfile,
    identity: StudentIdentity,
    date: string,
    currentDate: string,
  ): Promise<AttendanceRegister> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new BadRequestException('Укажите дату в формате ГГГГ-ММ-ДД.');
    }
    const parsedDate = new Date(`${date}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date
    ) {
      throw new BadRequestException('Указана некорректная дата.');
    }
    if (date > currentDate) {
      throw new BadRequestException('Нельзя отмечать посещаемость за будущую дату.');
    }

    const [semesterRows] = await this.database.getPool().execute<SemesterRow[]>(
      `SELECT DATE_FORMAT(sem.starts_on, '%Y-%m-%d') AS semester_start,
              DATE_FORMAT(sem.ends_on, '%Y-%m-%d') AS semester_end,
              swc.week_type
       FROM semesters sem
       LEFT JOIN semester_week_calendar swc
         ON swc.semester_id = sem.id
        AND swc.calendar_date = ?
       WHERE sem.starts_on <= ?
         AND sem.ends_on >= ?
       ORDER BY sem.starts_on DESC
       LIMIT 1`,
      [date, currentDate, currentDate],
    );
    const semester = semesterRows[0];
    if (!semester) {
      throw new ServiceUnavailableException(
        'Текущий семестр не настроен. Обратитесь к администратору.',
      );
    }
    if (date < semester.semester_start || date > currentDate) {
      throw new BadRequestException('Выберите дату текущего семестра не позже сегодняшнего дня.');
    }
    if (semester.week_type !== 'TOP' && semester.week_type !== 'BOTTOM') {
      throw new ServiceUnavailableException(
        'Для выбранной даты не настроен тип учебной недели.',
      );
    }

    const weekType = semester.week_type;
    const weekday = isoWeekday(date);
    const schedule = this.scheduleService.getSchedule(
      profile.course_name,
      profile.group_name,
    );
    const scheduledLessons = schedule.lessons.filter(
      (lesson) =>
        lesson.day_of_week === weekday &&
        (lesson.week_pattern === 'EVERY' || lesson.week_pattern === weekType),
    );
    const createdInstances = await this.ensureLessonInstances(
      date,
      identity.group_id,
      scheduledLessons,
    );
    let instances = createdInstances;
    if (createdInstances.length) {
      const placeholders = createdInstances.map(() => '?').join(', ');
      const [scheduledRows] = await this.database.getPool().execute<RowDataPacket[]>(
        `SELECT id
         FROM lesson_instances
         WHERE status = 'SCHEDULED'
           AND id IN (${placeholders})`,
        createdInstances.map(({ instance_id }) => instance_id),
      );
      const scheduledIds = new Set(scheduledRows.map((row) => String(row.id)));
      instances = createdInstances.filter(({ instance_id }) => scheduledIds.has(instance_id));
    }

    const [studentRows] = await this.database.getPool().execute<RegisterStudentRow[]>(
      `SELECT s.id AS student_id, s.full_name,
              GROUP_CONCAT(DISTINCT gr.role ORDER BY gr.role SEPARATOR ',') AS roles
       FROM group_memberships gm
       JOIN students s ON s.id = gm.student_id
       LEFT JOIN group_roles gr
         ON gr.membership_id = gm.id
        AND gr.starts_on <= ?
        AND (gr.ends_on IS NULL OR gr.ends_on >= ?)
       WHERE gm.group_id = ?
         AND gm.starts_on <= ?
         AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
       GROUP BY s.id, s.full_name
       ORDER BY s.full_name COLLATE utf8mb4_unicode_ci, s.id`,
      [date, date, identity.group_id, date, date],
    );

    let attendanceRows: RegisterAttendanceRow[] = [];
    if (instances.length && studentRows.length) {
      const lessonPlaceholders = instances.map(() => '?').join(', ');
      const studentPlaceholders = studentRows.map(() => '?').join(', ');
      const [rows] = await this.database.getPool().execute<RegisterAttendanceRow[]>(
        `SELECT lesson_instance_id, student_id, student_mark, marked_by_user_id
         FROM attendance
         WHERE lesson_instance_id IN (${lessonPlaceholders})
           AND student_id IN (${studentPlaceholders})`,
        [
          ...instances.map(({ instance_id }) => instance_id),
          ...studentRows.map((row) => String(row.student_id)),
        ],
      );
      attendanceRows = rows;
    }

    const attendanceByStudentLesson = new Map(
      attendanceRows.map((row) => [
        `${row.lesson_instance_id}:${row.student_id}`,
        row,
      ]),
    );
    return {
      date,
      current_date: currentDate,
      semester_start: semester.semester_start,
      week_type: weekType,
      course_name: profile.course_name,
      group_name: profile.group_name,
      lessons: instances.map(({ instance_id, lesson }) => ({
        ...lesson,
        instance_id,
        students: studentRows.map((row) => {
          const roles =
            typeof row.roles === 'string' ? row.roles.split(',') : [];
          const attendance = attendanceByStudentLesson.get(
            `${instance_id}:${row.student_id}`,
          );
          return {
            student_id: String(row.student_id),
            full_name: String(row.full_name),
            roles: roles.filter(
              (role): role is 'STAROSTA' | 'DEPUTY' =>
                role === 'STAROSTA' || role === 'DEPUTY',
            ),
            student_mark: attendance?.student_mark ?? null,
            marked_by_representative: attendance?.marked_by_user_id != null,
          };
        }),
      })),
    };
  }

  private async ensureLessonInstances(
    date: string,
    groupId: string,
    lessons: LessonResponse[],
  ): Promise<Array<{ instance_id: string; lesson: LessonResponse }>> {
    if (lessons.length === 0) return [];
    const connection = await this.database.getPool().getConnection();
    try {
      await connection.beginTransaction();
      const instances: Array<{ instance_id: string; lesson: LessonResponse }> = [];
      for (const lesson of lessons) {
        const sourceKey = createHash('sha256')
          .update(
            JSON.stringify([
              date,
              groupId,
              lesson.day_of_week,
              lesson.starts_at,
              lesson.ends_at,
              lesson.subject,
              lesson.instructor_name,
              lesson.room,
            ]),
          )
          .digest('hex');
        const [result] = await connection.execute<ResultSetHeader>(
          `INSERT INTO lesson_instances
             (source_key, lesson_date, starts_at, ends_at, subject, instructor_name, room)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
          [
            sourceKey,
            date,
            lesson.starts_at,
            lesson.ends_at,
            lesson.subject,
            lesson.instructor_name,
            lesson.room,
          ],
        );
        const instanceId = String(result.insertId);
        await connection.execute(
          `INSERT IGNORE INTO lesson_instance_groups (lesson_instance_id, group_id)
           VALUES (?, ?)`,
          [instanceId, groupId],
        );
        instances.push({ instance_id: instanceId, lesson });
      }
      await connection.commit();
      return instances;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  private async isAdministrator(appUserId: string): Promise<boolean> {
    const [rows] = await this.database.getPool().execute<RowDataPacket[]>(
      'SELECT telegram_user_id FROM app_users WHERE id = ? LIMIT 1',
      [appUserId],
    );
    return Boolean(rows[0] && isConfiguredAdmin(String(rows[0].telegram_user_id)));
  }
}
