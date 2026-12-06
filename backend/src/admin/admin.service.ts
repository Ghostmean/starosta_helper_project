import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { ResultSetHeader, RowDataPacket } from 'mysql2';
import { isConfiguredAdmin } from '../common/admin-access';
import {
  addIsoDays,
  isIsoDate,
  isoWeekday,
  localSchoolDate,
  SchoolWeekType,
} from '../common/school-calendar';
import { DatabaseService } from '../database/database.service';
import {
  ScheduleGroup,
  ScheduleService,
} from '../schedule/schedule.service';

export type GroupRole = 'STAROSTA' | 'DEPUTY';

export interface GroupStudent {
  student_id: string;
  full_name: string;
  roles: GroupRole[];
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ScheduleService) private readonly scheduleService: ScheduleService,
  ) {}

  getGroups(): ScheduleGroup[] {
    return this.scheduleService.getGroups();
  }

  async assertAdministrator(appUserId: string): Promise<void> {
    const [rows] = await this.database.getPool().execute<RowDataPacket[]>(
      'SELECT telegram_user_id FROM app_users WHERE id = ? LIMIT 1',
      [appUserId],
    );
    if (!rows[0] || !isConfiguredAdmin(String(rows[0].telegram_user_id))) {
      throw new ForbiddenException('Это действие доступно только администратору приложения.');
    }
  }

  async createTeacherActivationCode(appUserId: string): Promise<{ code: string }> {
    await this.assertAdministrator(appUserId);
    const code = randomBytes(24).toString('base64url');
    const codeHash = createHash('sha256').update(code).digest('hex');
    await this.database.getPool().execute(
      `INSERT INTO teacher_activation_codes
         (code_hash, created_by_user_id, expires_at)
       VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 24 HOUR))`,
      [codeHash, appUserId],
    );
    return { code };
  }

  async setSemesterCalendar(
    appUserId: string,
    name: string,
    startsOn: string,
    endsOn: string,
    weekAnchorDate: string,
    firstWeekType: SchoolWeekType,
  ): Promise<{ dates_created: number }> {
    await this.assertAdministrator(appUserId);
    if (
      !isIsoDate(startsOn) ||
      !isIsoDate(endsOn) ||
      !isIsoDate(weekAnchorDate) ||
      endsOn < startsOn ||
      weekAnchorDate < startsOn ||
      weekAnchorDate > endsOn ||
      isoWeekday(weekAnchorDate) !== 1
    ) {
      throw new BadRequestException('Укажите корректные даты семестра и начала чередования недель.');
    }
    const dayCount =
      (Date.parse(`${endsOn}T00:00:00.000Z`) -
        Date.parse(`${startsOn}T00:00:00.000Z`)) /
        86_400_000 +
      1;
    if (dayCount > 370) {
      throw new BadRequestException('Семестр не может длиться более 370 дней.');
    }

    const connection = await this.database.getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [overlaps] = await connection.execute<RowDataPacket[]>(
        `SELECT id
         FROM semesters
         WHERE name <> ?
           AND starts_on <= ?
           AND ends_on >= ?
         FOR UPDATE`,
        [name, endsOn, startsOn],
      );
      if (overlaps.length) {
        throw new ConflictException('Даты пересекаются с другим учебным семестром.');
      }

      const [semesterResult] = await connection.execute<ResultSetHeader>(
        `INSERT INTO semesters (name, starts_on, ends_on)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE
           id = LAST_INSERT_ID(id),
           starts_on = VALUES(starts_on),
           ends_on = VALUES(ends_on)`,
        [name, startsOn, endsOn],
      );
      const semesterId = String(semesterResult.insertId);
      await connection.execute(
        'DELETE FROM semester_week_calendar WHERE semester_id = ?',
        [semesterId],
      );

      for (let offset = 0; offset < dayCount; offset += 1) {
        const date = addIsoDays(startsOn, offset);
        const weekOffset = Math.floor(
          (Date.parse(`${date}T00:00:00.000Z`) -
            Date.parse(`${weekAnchorDate}T00:00:00.000Z`)) /
            (7 * 86_400_000),
        );
        const isFirstWeek = ((weekOffset % 2) + 2) % 2 === 0;
        const weekType = isFirstWeek
          ? firstWeekType
          : firstWeekType === 'TOP'
            ? 'BOTTOM'
            : 'TOP';
        await connection.execute(
          `INSERT INTO semester_week_calendar (semester_id, calendar_date, week_type)
           VALUES (?, ?, ?)`,
          [semesterId, date, weekType],
        );
      }

      await connection.commit();
      return { dates_created: dayCount };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async setCalendarWeekType(
    appUserId: string,
    date: string,
    weekType: SchoolWeekType,
  ): Promise<void> {
    await this.assertAdministrator(appUserId);
    if (!isIsoDate(date)) throw new BadRequestException('Некорректная дата календаря.');

    const [semesters] = await this.database.getPool().execute<RowDataPacket[]>(
      `SELECT id
       FROM semesters
       WHERE starts_on <= ? AND ends_on >= ?
       ORDER BY starts_on DESC
       LIMIT 1`,
      [date, date],
    );
    if (!semesters[0]) {
      throw new NotFoundException('Для этой даты сначала настройте учебный семестр.');
    }
    await this.database.getPool().execute(
      `INSERT INTO semester_week_calendar (semester_id, calendar_date, week_type)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE week_type = VALUES(week_type)`,
      [semesters[0].id, date, weekType],
    );
  }

  async listStudents(
    appUserId: string,
    courseName: string,
    groupName: string,
  ): Promise<GroupStudent[]> {
    await this.assertAdministrator(appUserId);
    const currentDate = localSchoolDate();
    const [rows] = await this.database.getPool().execute<RowDataPacket[]>(
      `SELECT s.id AS student_id, s.full_name,
              GROUP_CONCAT(DISTINCT gr.role ORDER BY gr.role SEPARATOR ',') AS roles
       FROM study_groups sg
       JOIN group_memberships gm ON gm.group_id = sg.id
       JOIN students s ON s.id = gm.student_id
       LEFT JOIN group_roles gr
         ON gr.membership_id = gm.id
        AND gr.starts_on <= ?
        AND (gr.ends_on IS NULL OR gr.ends_on >= ?)
       WHERE sg.course_name = ?
         AND sg.name = ?
         AND gm.starts_on <= ?
         AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
       GROUP BY s.id, s.full_name
       ORDER BY s.full_name`,
      [currentDate, currentDate, courseName, groupName, currentDate, currentDate],
    );
    return rows.map((row) => {
      const roles = typeof row.roles === 'string' ? row.roles.split(',') : [];
      return {
        student_id: String(row.student_id),
        full_name: String(row.full_name),
        roles: roles.filter(
          (role): role is GroupRole => role === 'STAROSTA' || role === 'DEPUTY',
        ),
      };
    });
  }

  async setGroupRole(
    appUserId: string,
    studentId: string,
    courseName: string,
    groupName: string,
    role: GroupRole,
    assigned: boolean,
  ): Promise<void> {
    await this.assertAdministrator(appUserId);
    if (!/^\d+$/.test(studentId)) {
      throw new BadRequestException('Некорректный идентификатор студента.');
    }

    const currentDate = localSchoolDate();
    const connection = await this.database.getPool().getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute<RowDataPacket[]>(
        `SELECT gm.id AS membership_id, gm.group_id
         FROM group_memberships gm
         JOIN students s ON s.id = gm.student_id
         JOIN study_groups sg ON sg.id = gm.group_id
         WHERE s.id = ?
           AND sg.course_name = ?
           AND sg.name = ?
           AND gm.starts_on <= ?
           AND (gm.ends_on IS NULL OR gm.ends_on >= ?)
         FOR UPDATE`,
        [studentId, courseName, groupName, currentDate, currentDate],
      );
      const membership = rows[0];
      if (!membership) throw new NotFoundException('Студент не найден в выбранной группе.');

      if (assigned) {
        const [existing] = await connection.execute<RowDataPacket[]>(
          `SELECT id FROM group_roles
           WHERE membership_id = ?
             AND role = ?
             AND starts_on <= ?
             AND (ends_on IS NULL OR ends_on >= ?)
           LIMIT 1`,
          [membership.membership_id, role, currentDate, currentDate],
        );
        if (existing[0]) {
          await connection.commit();
          return;
        }

        if (role === 'STAROSTA') {
          await connection.execute(
            `DELETE gr FROM group_roles gr
             JOIN group_memberships gm ON gm.id = gr.membership_id
             WHERE gm.group_id = ?
               AND gr.role = 'STAROSTA'
               AND gr.starts_on >= ?
               AND (gr.ends_on IS NULL OR gr.ends_on >= ?)`,
            [membership.group_id, currentDate, currentDate],
          );
          await connection.execute(
            `UPDATE group_roles gr
             JOIN group_memberships gm ON gm.id = gr.membership_id
             SET gr.ends_on = DATE_SUB(?, INTERVAL 1 DAY)
             WHERE gm.group_id = ?
               AND gr.role = 'STAROSTA'
               AND gr.starts_on < ?
               AND (gr.ends_on IS NULL OR gr.ends_on >= ?)`,
            [currentDate, membership.group_id, currentDate, currentDate],
          );
        }

        await connection.execute(
          `INSERT INTO group_roles (membership_id, role, starts_on)
           VALUES (?, ?, ?)`,
          [membership.membership_id, role, currentDate],
        );
      } else {
        await connection.execute(
          `DELETE FROM group_roles
           WHERE membership_id = ?
             AND role = ?
             AND starts_on >= ?
             AND (ends_on IS NULL OR ends_on >= ?)`,
          [membership.membership_id, role, currentDate, currentDate],
        );
        await connection.execute(
          `UPDATE group_roles
           SET ends_on = DATE_SUB(?, INTERVAL 1 DAY)
           WHERE membership_id = ?
             AND role = ?
             AND starts_on < ?
             AND (ends_on IS NULL OR ends_on >= ?)`,
          [currentDate, membership.membership_id, role, currentDate, currentDate],
        );
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}
