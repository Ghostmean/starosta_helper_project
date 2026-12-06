import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RowDataPacket } from 'mysql2';
import { isConfiguredAdmin } from '../common/admin-access';
import { localSchoolDate } from '../common/school-calendar';
import { DatabaseService } from '../database/database.service';

export type ProfileRole = 'STUDENT' | 'TEACHER' | 'ADMIN';

export interface StudentProfile {
  role: ProfileRole;
  is_admin?: boolean;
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

export interface StudentProfileUpdate {
  full_name: string;
  email: string;
}

export function parseStudentProfileUpdate(body: unknown): StudentProfileUpdate {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequestException('Некорректные данные профиля.');
  }
  const values = body as Record<string, unknown>;
  const fullName = values.full_name;
  const email = values.email;
  if (
    typeof fullName !== 'string' ||
    !fullName.trim() ||
    fullName.trim().length > 200 ||
    !/^[\p{L}\p{M}][\p{L}\p{M}\s.'’-]*$/u.test(fullName.trim())
  ) {
    throw new BadRequestException('Укажите корректное ФИО.');
  }
  if (
    typeof email !== 'string' ||
    !email.trim() ||
    email.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    throw new BadRequestException('Укажите корректный адрес электронной почты.');
  }
  return { full_name: fullName.trim(), email: email.trim().toLowerCase() };
}

@Injectable()
export class ProfileService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
  ) {}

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
    const isAdmin = isConfiguredAdmin(String(user.telegram_user_id));

    const currentDate = localSchoolDate();
    const [studentRows] = await this.database.getPool().execute<StudentProfileRow[]>(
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
    const student = studentRows[0];
    if (student) {
      return {
        role: 'STUDENT',
        is_admin: isAdmin,
        full_name: student.full_name,
        phone: student.phone_number,
        email: student.email,
        course_name: student.course_name,
        group_name: student.group_name,
      };
    }

    const [teacherRows] = await this.database.getPool().execute<TeacherProfileRow[]>(
      `SELECT app_user_id, full_name, instructor_name
       FROM teachers
       WHERE app_user_id = ?
       LIMIT 1`,
      [appUserId],
    );
    const teacher = teacherRows[0];
    if (teacher) {
      return {
        role: 'TEACHER',
        is_admin: isAdmin,
        full_name: teacher.full_name,
        phone: null,
        email: null,
        course_name: '',
        group_name: '',
        instructor_name: teacher.instructor_name,
      };
    }

    if (isAdmin) {
      return {
        role: 'ADMIN',
        is_admin: true,
        full_name: [user.first_name, user.last_name].filter(Boolean).join(' '),
        phone: null,
        email: null,
        course_name: '',
        group_name: '',
      };
    }
    throw new NotFoundException('Активный профиль студента не найден.');
  }

  async updateStudentProfile(
    appUserId: string,
    update: StudentProfileUpdate,
  ): Promise<StudentProfile> {
    const profile = await this.getProfile(appUserId);
    if (profile.role !== 'STUDENT') {
      throw new ForbiddenException('Редактировать профиль студента может только студент.');
    }

    try {
      await this.database.getPool().execute(
        `UPDATE students
         SET full_name = ?, email = ?
         WHERE app_user_id = ?`,
        [update.full_name, update.email, appUserId],
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'ER_DUP_ENTRY'
      ) {
        throw new ConflictException('Этот адрес электронной почты уже используется.');
      }
      throw error;
    }

    return this.getProfile(appUserId);
  }
}
