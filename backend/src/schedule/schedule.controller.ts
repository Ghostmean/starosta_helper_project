import {
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ProfileService } from '../auth/profile.service';
import { readSessionCookie, verifySessionToken } from '../common/session-token';
import {
  ScheduleGroup,
  ScheduleResponse,
  ScheduleService,
  TeacherScheduleResponse,
} from './schedule.service';

@Controller('api/schedule')
export class ScheduleController {
  constructor(
    @Inject(ScheduleService) private readonly scheduleService: ScheduleService,
    @Inject(ProfileService) private readonly profileService: ProfileService,
  ) {}

  @Get()
  async getSchedule(
    @Req() request: Request,
    @Query('course') courseName?: string,
    @Query('group') groupName?: string,
  ): Promise<ScheduleResponse> {
    const token = readSessionCookie(request.headers.cookie);
    if (token) {
      const appUserId = verifySessionToken(token);
      const profile = await this.profileService.getProfile(appUserId);
      if (profile.role !== 'STUDENT') {
        throw new ForbiddenException('Расписание учебной группы доступно студентам.');
      }
      return this.scheduleService.getSchedule(profile.course_name, profile.group_name);
    }

    if (!courseName || !groupName) {
      throw new UnauthorizedException('Для гостевого просмотра выберите курс и группу.');
    }
    return this.scheduleService.getSchedule(courseName, groupName);
  }

  @Get('groups')
  getGroups(): ScheduleGroup[] {
    return this.scheduleService.getGroups();
  }

  @Get('instructors')
  getInstructors(): string[] {
    return this.scheduleService.getInstructors();
  }

  @Get('teacher')
  async getTeacherSchedule(
    @Req() request: Request,
  ): Promise<TeacherScheduleResponse> {
    const token = readSessionCookie(request.headers.cookie);
    if (!token) throw new UnauthorizedException('Войдите в аккаунт преподавателя.');
    const profile = await this.profileService.getProfile(verifySessionToken(token));
    if (profile.role !== 'TEACHER' || !profile.instructor_name) {
      throw new ForbiddenException('Расписание преподавателя недоступно для этого профиля.');
    }
    return this.scheduleService.getTeacherSchedule(profile.instructor_name);
  }
}
