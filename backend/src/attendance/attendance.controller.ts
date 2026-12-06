import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  AbsenceReason,
  AttendanceService,
  ReviewedMark,
  StudentMark,
} from './attendance.service';
import { readSessionCookie, verifySessionToken } from '../common/session-token';

interface MarkBody {
  instance_id?: unknown;
  student_mark?: unknown;
  absence_reason?: unknown;
}

interface ReviewBody {
  reviewed_mark?: unknown;
}

interface GroupAttendanceBody {
  instance_id?: unknown;
  student_id?: unknown;
  date?: unknown;
  student_mark?: unknown;
}

function currentAppUserId(request: Request): string {
  const token = readSessionCookie(request.headers.cookie);
  if (!token) throw new UnauthorizedException('Войдите в Mini App.');
  return verifySessionToken(token);
}

function isStudentMark(value: unknown): value is StudentMark {
  return value === 'PRESENT' || value === 'LATE' || value === 'ABSENT';
}

function isAbsenceReason(value: unknown): value is AbsenceReason {
  return value === 'ILLNESS' || value === 'OTHER';
}

function isReviewedMark(value: unknown): value is ReviewedMark {
  return value === 'EXCUSED' || value === 'UNEXCUSED';
}

@Controller('api/attendance')
export class AttendanceController {
  constructor(
    @Inject(AttendanceService) private readonly attendanceService: AttendanceService,
  ) {}

  @Get('today')
  getToday(@Req() request: Request) {
    return this.attendanceService.getToday(currentAppUserId(request));
  }

  @Post('mark')
  async mark(@Req() request: Request, @Body() body: MarkBody) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Некорректная отметка посещаемости.');
    }
    if (typeof body.instance_id !== 'string' || !isStudentMark(body.student_mark)) {
      throw new BadRequestException('Укажите занятие и отметку посещаемости.');
    }
    const absenceReason =
      body.absence_reason === undefined || body.absence_reason === null
        ? null
        : isAbsenceReason(body.absence_reason)
          ? body.absence_reason
          : undefined;
    if (absenceReason === undefined) {
      throw new BadRequestException('Неизвестная причина отсутствия.');
    }
    await this.attendanceService.mark(
      currentAppUserId(request),
      body.instance_id,
      body.student_mark,
      absenceReason,
    );
    return { ok: true };
  }

  @Get('review-queue')
  getReviewQueue(@Req() request: Request) {
    return this.attendanceService.getReviewQueue(currentAppUserId(request));
  }

  @Get('group-roster')
  getGroupRoster(@Req() request: Request) {
    return this.attendanceService.getGroupRoster(currentAppUserId(request));
  }

  @Get('register')
  getAttendanceRegister(
    @Req() request: Request,
    @Query('date') date?: string,
  ) {
    return this.attendanceService.getAttendanceRegister(
      currentAppUserId(request),
      date,
    );
  }

  @Get('summary')
  getStudentAttendanceSummary(@Req() request: Request) {
    return this.attendanceService.getStudentAttendanceSummary(
      currentAppUserId(request),
    );
  }

  @Get('weekly-report')
  getWeeklyAttendanceReport(
    @Req() request: Request,
    @Query('date') date?: string,
  ) {
    return this.attendanceService.getWeeklyAttendanceReport(
      currentAppUserId(request),
      date,
    );
  }

  @Post('register/mark')
  async markGroupAttendance(
    @Req() request: Request,
    @Body() body: GroupAttendanceBody,
  ) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Некорректная отметка посещаемости группы.');
    }
    if (
      typeof body.instance_id !== 'string' ||
      typeof body.student_id !== 'string' ||
      typeof body.date !== 'string' ||
      !isStudentMark(body.student_mark)
    ) {
      throw new BadRequestException('Укажите дату, занятие, студента и статус посещаемости.');
    }
    await this.attendanceService.markGroupAttendance(
      currentAppUserId(request),
      body.instance_id,
      body.student_id,
      body.date,
      body.student_mark,
    );
    return { ok: true };
  }

  @Post(':attendanceId/review')
  async review(
    @Req() request: Request,
    @Param('attendanceId') attendanceId: string,
    @Body() body: ReviewBody,
  ) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw new BadRequestException('Некорректное решение по отметке.');
    }
    if (!isReviewedMark(body.reviewed_mark)) {
      throw new BadRequestException('Выберите уважительную или неуважительную причину.');
    }
    await this.attendanceService.review(
      currentAppUserId(request),
      attendanceId,
      body.reviewed_mark,
    );
    return { ok: true };
  }
}
