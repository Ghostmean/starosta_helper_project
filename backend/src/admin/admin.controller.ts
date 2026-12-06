import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { isIsoDate, isSchoolWeekType } from '../common/school-calendar';
import { readSessionCookie, verifySessionToken } from '../common/session-token';
import { AdminService } from './admin.service';

interface GroupRoleBody {
  student_id?: unknown;
  course_name?: unknown;
  group_name?: unknown;
  role?: unknown;
  assigned?: unknown;
}

interface SemesterCalendarBody {
  name?: unknown;
  starts_on?: unknown;
  ends_on?: unknown;
  week_anchor_date?: unknown;
  first_week_type?: unknown;
}

interface CalendarDateBody {
  date?: unknown;
  week_type?: unknown;
}

function currentAppUserId(request: Request): string {
  const token = readSessionCookie(request.headers.cookie);
  if (!token) throw new UnauthorizedException('Войдите как администратор.');
  return verifySessionToken(token);
}

function requiredString(value: unknown, field: string, maxLength: number): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > maxLength
  ) {
    throw new BadRequestException(`Поле ${field} заполнено некорректно.`);
  }
  return value.trim();
}

@Controller('api/admin')
export class AdminController {
  constructor(@Inject(AdminService) private readonly adminService: AdminService) {}

  @Get('groups')
  async groups(@Req() request: Request) {
    await this.adminService.assertAdministrator(currentAppUserId(request));
    return this.adminService.getGroups();
  }

  @Get('students')
  async students(
    @Req() request: Request,
    @Query('course') courseName?: string,
    @Query('group') groupName?: string,
  ) {
    if (!courseName || !groupName) {
      throw new BadRequestException('Выберите курс и группу.');
    }
    return this.adminService.listStudents(
      currentAppUserId(request),
      courseName,
      groupName,
    );
  }

  @Post('teacher-codes')
  createTeacherCode(@Req() request: Request) {
    return this.adminService.createTeacherActivationCode(currentAppUserId(request));
  }

  @Post('semester-calendar')
  setSemesterCalendar(@Req() request: Request, @Body() body: SemesterCalendarBody) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Некорректные данные семестра.');
    }
    if (!isSchoolWeekType(body.first_week_type)) {
      throw new BadRequestException('Укажите тип первой недели: верхняя или нижняя.');
    }
    return this.adminService.setSemesterCalendar(
      currentAppUserId(request),
      requiredString(body.name, 'name', 50),
      requiredString(body.starts_on, 'starts_on', 10),
      requiredString(body.ends_on, 'ends_on', 10),
      requiredString(body.week_anchor_date, 'week_anchor_date', 10),
      body.first_week_type,
    );
  }

  @Post('calendar-date')
  async setCalendarDate(@Req() request: Request, @Body() body: CalendarDateBody) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Некорректная запись календаря.');
    }
    if (!isIsoDate(body.date) || !isSchoolWeekType(body.week_type)) {
      throw new BadRequestException('Укажите корректные дату и тип недели.');
    }
    await this.adminService.setCalendarWeekType(
      currentAppUserId(request),
      body.date,
      body.week_type,
    );
    return { ok: true };
  }

  @Post('group-role')
  async setGroupRole(@Req() request: Request, @Body() body: GroupRoleBody) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Некорректные данные роли.');
    }
    const role = body.role;
    if (role !== 'STAROSTA' && role !== 'DEPUTY') {
      throw new BadRequestException('Неизвестная роль старосты.');
    }
    if (typeof body.assigned !== 'boolean') {
      throw new BadRequestException('Укажите, назначить или снять роль.');
    }
    await this.adminService.setGroupRole(
      currentAppUserId(request),
      requiredString(body.student_id, 'student_id', 20),
      requiredString(body.course_name, 'course_name', 80),
      requiredString(body.group_name, 'group_name', 80),
      role,
      body.assigned,
    );
    return { ok: true };
  }
}
