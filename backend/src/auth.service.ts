import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ResultSetHeader, RowDataPacket } from 'mysql2';
import { isConfiguredAdmin } from './admin-access';
import { DatabaseService } from './database.service';
import {
  ScheduleGroup,
  ScheduleService,
} from './schedule.service';
import { localSchoolDate } from './school-calendar';
import {
  assertSessionConfiguration,
  createSessionToken,
} from './session-token';
import { TelegramUser, verifyTelegramInitData } from './telegram-auth';

export interface StudentRegistration {
  full_name: string;
  phone: string;
  email: string;
  course_name: string;
  group_name: string;
}

export interface TeacherRegistration {
  activation_code: string;
  full_name: string;
  instructor_name: string;
}

export type ProfileRole = 'STUDENT' | 'TEACHER' | 'ADMIN';

export interface StudentProfile {
  role: ProfileRole;
  full_name: string;
  phone: string | null;
  email: string | null;
  course_name: string;
  group_name: string;
  instructor_name?: string;
}

interface StudentProfileRow extends RowDataPacket {
  app_user_id: string;
  full_name: string;
  phone_number: string | null;
  email: string | null;
  course_name: string;
  group_name: string;
}

interface TeacherProfileRow extends RowDataPacket {
  app_user_id: string;
  full_name: string;
  instructor_name: string;
}

function readNonEmptyString(
  body: Record<string, unknown>,
  field: string,
  maxLength: number,
): string {
  const value = body[field];
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > maxLength) {
    throw new BadRequestException(`Поле ${field} заполнено некорректно.`);
  }
  return value.trim();
}

export function parseRegistrationBody(body: unknown): StudentRegistration {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('Некорректные данные регистрации.');
  }

  const values = body as Record<string, unknown>;
  if (values.personal_data_consent !== true) {
    throw new BadRequestException('Для регистрации необходимо согласие на обработку данных.');
  }
  const fullName = readNonEmptyString(values, 'full_name', 200);
  const phone = readNonEmptyString(values, 'phone', 32);
  const email = readNonEmptyString(values, 'email', 254).toLowerCase();
  const courseName = readNonEmptyString(values, 'course_name', 80);
  const groupName = readNonEmptyString(values, 'group_name', 80);

  if (!/^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u.test(fullName)) {
    throw new BadRequestException('Укажите ФИО без цифр и специальных символов.');
  }
  if (!/^\+?[0-9\s()-]{7,32}$/.test(phone)) {
    throw new BadRequestException('Укажите корректный номер телефона.');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException('Укажите корректный адрес электронной почты.');
  }

  return {
    full_name: fullName,
    phone,
    email,
    course_name: courseName,
    group_name: groupName,
  };
}

export function parseTeacherRegistrationBody(body: unknown): TeacherRegistration {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('Некорректные данные регистрации преподавателя.');
  }

  const values = body as Record<string, unknown>;
  if (values.personal_data_consent !== true) {
    throw new BadRequestException('Для регистрации необходимо согласие на обработку данных.');
  }
  const fullName = readNonEmptyString(values, 'full_name', 200);
  const activationCode = readNonEmptyString(values, 'activation_code', 128);
  const instructorName = readNonEmptyString(values, 'instructor_name', 200);
  if (!/^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u.test(fullName)) {
    throw new BadRequestException('Укажите ФИО без цифр и специальных символов.');
  }

  return {
    activation_code: activationCode,
    full_name: fullName,
    instructor_name: instructorName,
  };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ScheduleService) private readonly scheduleService: ScheduleService,
  ) {}

  async login(initData: string): Promise<{ token: string; profile: StudentProfile }> {
    const telegramUser = this.verifyInitData(initData);
    assertSessionConfiguration();
    if (isConfiguredAdmin(telegramUser.id)) {
      const appUserId = await this.upsertTelegramUser(telegramUser);
      return {
        token: createSessionToken(appUserId),
        profile: {
          role: 'ADMIN',
          full_name: [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' '),
          phone: null,
          email: null,
          course_name: '',
          group_name: '',
        },
      };
    }

    const [teacherRows] = await this.database.getPool().execute<TeacherProfileRow[]>(
      `SELECT au.id AS app_user_id, t.full_name, t.instructor_name
       FROM app_users au
       JOIN teachers t ON t.app_user_id = au.id
       WHERE au.telegram_user_id = ?
       LIMIT 1`,
      [String(telegramUser.id)],
    );
    const teacher = teacherRows[0];
    if (teacher) {
      return {
        token: createSessionToken(teacher.app_user_id),
        profile: {
          role: 'TEACHER',
          full_name: teacher.full_name,
          phone: null,
          email: null,
          course_name: '',
          group_name: '',
          instructor_name: teacher.instructor_name,
        },
      };
    }

    const currentDate = localSchoolDate();
    const [rows] = await this.database.getPool().execute<StudentProfileRow[]>(
      `SELECT au.id AS app_user_id, s.full_name, s.phone_number, s.email,
              sg.course_name, sg.name AS group_name
       FROM app_users au
       JOIN students s ON s.app_user_id = au.id
       JOIN group_memberships gm ON gm.student_id = s.id
       JOIN study_groups sg ON sg.id = gm.group_id
       WHERE au.telegram_user_id = ?
         AND gm.starts_on <= ?
         AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
       ORDER BY gm.starts_on DESC, gm.id DESC
       LIMIT 1`,
      [String(telegramUser.id), currentDate, currentDate],
    );
    const row = rows[0];
    if (!row) {
      throw new NotFoundException({
        code: 'PROFILE_NOT_FOUND',
        message: 'Профиль не найден. Зарегистрируйтесь, чтобы войти.',
      });
    }

    return {
      token: createSessionToken(row.app_user_id),
      profile: this.toStudentProfile(row),
    };
  }

  async register(
    initData: string,
    registration: StudentRegistration,
  ): Promise<{ token: string; profile: StudentProfile }> {
    const telegramUser = this.verifyInitData(initData);
    assertSessionConfiguration();
    if (isConfiguredAdmin(telegramUser.id)) {
      throw new ConflictException('Администратор не регистрируется как студент.');
    }
    const selectedGroup = this.findScheduleGroup(
      registration.course_name,
      registration.group_name,
    );
    if (!selectedGroup) {
      throw new BadRequestException('Выбранная группа отсутствует в расписании.');
    }

    const connection = await this.database.getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [userResult] = await connection.execute<ResultSetHeader>(
        `INSERT INTO app_users (telegram_user_id, telegram_username, first_name, last_name)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
        [
          String(telegramUser.id),
          telegramUser.username ?? null,
          telegramUser.first_name,
          telegramUser.last_name ?? null,
        ],
      );
      const appUserId = String(userResult.insertId);

      const [existingStudents] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM students WHERE app_user_id = ? LIMIT 1',
        [appUserId],
      );
      const [existingTeachers] = await connection.execute<RowDataPacket[]>(
        'SELECT id FROM teachers WHERE app_user_id = ? LIMIT 1',
        [appUserId],
      );
      if (existingStudents.length || existingTeachers.length) {
        throw new ConflictException('Для этого Telegram-аккаунта профиль уже создан.');
      }

      const [groupResult] = await connection.execute<ResultSetHeader>(
        `INSERT INTO study_groups (name, course_name)
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
        [selectedGroup.group_name, selectedGroup.course_name],
      );
      const groupId = String(groupResult.insertId);

      const [studentResult] = await connection.execute<ResultSetHeader>(
        `INSERT INTO students (app_user_id, full_name, phone_number, email)
        VALUES (?, ?, ?, ?)`,
        [appUserId, registration.full_name, registration.phone, registration.email],
      );
      const studentId = String(studentResult.insertId);

      await connection.execute(
        `INSERT INTO group_memberships (group_id, student_id, starts_on)
         VALUES (?, ?, ?)`,
        [groupId, studentId, localSchoolDate()],
      );
      await connection.commit();

      return {
        token: createSessionToken(appUserId),
        profile: {
          role: 'STUDENT',
          full_name: registration.full_name,
          phone: registration.phone,
          email: registration.email,
          course_name: selectedGroup.course_name,
          group_name: selectedGroup.group_name,
        },
      };
    } catch (error) {
      await connection.rollback();
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ER_DUP_ENTRY'
      ) {
        throw new ConflictException(
          'Аккаунт с таким Telegram или адресом почты уже зарегистрирован.',
        );
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  async registerTeacher(
    initData: string,
    registration: TeacherRegistration,
  ): Promise<{ token: string; profile: StudentProfile }> {
    const telegramUser = this.verifyInitData(initData);
    assertSessionConfiguration();
    if (isConfiguredAdmin(telegramUser.id)) {
      throw new ConflictException('Администратор не может создать профиль преподавателя.');
    }
    if (!this.scheduleService.getInstructors().includes(registration.instructor_name)) {
      throw new BadRequestException('Выбранного преподавателя нет в расписании.');
    }

    const codeHash = createHash('sha256')
      .update(registration.activation_code)
      .digest('hex');
    const connection = await this.database.getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [codeRows] = await connection.execute<RowDataPacket[]>(
        `SELECT id
         FROM teacher_activation_codes
         WHERE code_hash = ?
           AND used_at IS NULL
           AND expires_at > UTC_TIMESTAMP(6)
         FOR UPDATE`,
        [codeHash],
      );
      if (!codeRows[0]) {
        throw new BadRequestException('Код активации недействителен, уже использован или истёк.');
      }

      const [userResult] = await connection.execute<ResultSetHeader>(
        `INSERT INTO app_users (telegram_user_id, telegram_username, first_name, last_name)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
        [
          String(telegramUser.id),
          telegramUser.username ?? null,
          telegramUser.first_name,
          telegramUser.last_name ?? null,
        ],
      );
      const appUserId = String(userResult.insertId);
      const [existingProfiles] = await connection.execute<RowDataPacket[]>(
        `SELECT id FROM students WHERE app_user_id = ?
         UNION ALL
         SELECT id FROM teachers WHERE app_user_id = ?
         LIMIT 1`,
        [appUserId, appUserId],
      );
      if (existingProfiles.length) {
        throw new ConflictException('Для этого Telegram-аккаунта профиль уже создан.');
      }

      await connection.execute(
        `INSERT INTO teachers (app_user_id, full_name, instructor_name)
         VALUES (?, ?, ?)`,
        [appUserId, registration.full_name, registration.instructor_name],
      );
      const [codeUpdate] = await connection.execute<ResultSetHeader>(
        `UPDATE teacher_activation_codes
         SET used_by_user_id = ?, used_at = UTC_TIMESTAMP(6)
         WHERE id = ? AND used_at IS NULL`,
        [appUserId, codeRows[0].id],
      );
      if (codeUpdate.affectedRows !== 1) {
        throw new ConflictException('Код активации уже был использован.');
      }
      await connection.commit();

      return {
        token: createSessionToken(appUserId),
        profile: {
          role: 'TEACHER',
          full_name: registration.full_name,
          phone: null,
          email: null,
          course_name: '',
          group_name: '',
          instructor_name: registration.instructor_name,
        },
      };
    } catch (error) {
      await connection.rollback();
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ER_DUP_ENTRY'
      ) {
        throw new ConflictException(
          'Для этого Telegram-аккаунта или преподавателя уже создан профиль.',
        );
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  async getProfile(appUserId: string): Promise<StudentProfile> {
    const [userRows] = await this.database.getPool().execute<RowDataPacket[]>(
      `SELECT telegram_user_id, first_name, last_name
       FROM app_users
       WHERE id = ?
       LIMIT 1`,
      [appUserId],
    );
    const user = userRows[0];
    if (!user) throw new NotFoundException('Профиль пользователя не найден.');
    if (isConfiguredAdmin(String(user.telegram_user_id))) {
      return {
        role: 'ADMIN',
        full_name: [user.first_name, user.last_name].filter(Boolean).join(' '),
        phone: null,
        email: null,
        course_name: '',
        group_name: '',
      };
    }

    const [teacherRows] = await this.database.getPool().execute<TeacherProfileRow[]>(
      `SELECT app_user_id, full_name, instructor_name
       FROM teachers
       WHERE app_user_id = ?
       LIMIT 1`,
      [appUserId],
    );
    if (teacherRows[0]) {
      return {
        role: 'TEACHER',
        full_name: teacherRows[0].full_name,
        phone: null,
        email: null,
        course_name: '',
        group_name: '',
        instructor_name: teacherRows[0].instructor_name,
      };
    }

    const currentDate = localSchoolDate();
    const [rows] = await this.database.getPool().execute<StudentProfileRow[]>(
      `SELECT au.id AS app_user_id, s.full_name, s.phone_number, s.email,
              sg.course_name, sg.name AS group_name
       FROM app_users au
       JOIN students s ON s.app_user_id = au.id
       JOIN group_memberships gm ON gm.student_id = s.id
       JOIN study_groups sg ON sg.id = gm.group_id
       WHERE au.id = ?
         AND gm.starts_on <= ?
         AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
       ORDER BY gm.starts_on DESC, gm.id DESC
       LIMIT 1`,
      [appUserId, currentDate, currentDate],
    );
    if (!rows[0]) throw new NotFoundException('Активный профиль студента не найден.');
    return this.toStudentProfile(rows[0]);
  }

  private async upsertTelegramUser(user: TelegramUser): Promise<string> {
    const [result] = await this.database.getPool().execute<ResultSetHeader>(
      `INSERT INTO app_users (telegram_user_id, telegram_username, first_name, last_name)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
      [
        String(user.id),
        user.username ?? null,
        user.first_name,
        user.last_name ?? null,
      ],
    );
    return String(result.insertId);
  }

  private verifyInitData(initData: string): TelegramUser {
    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!botToken) {
      throw new BadRequestException(
        'Вход через Telegram пока недоступен: настройте токен Telegram-бота.',
      );
    }
    return verifyTelegramInitData(initData, botToken);
  }

  private findScheduleGroup(courseName: string, groupName: string): ScheduleGroup | undefined {
    return this.scheduleService
      .getGroups()
      .find(
        (group) =>
          group.course_name === courseName && group.group_name === groupName,
      );
  }

  private toStudentProfile(row: StudentProfileRow): StudentProfile {
    return {
      role: 'STUDENT',
      full_name: row.full_name,
      phone: row.phone_number,
      email: row.email,
      course_name: row.course_name,
      group_name: row.group_name,
    };
  }
}
