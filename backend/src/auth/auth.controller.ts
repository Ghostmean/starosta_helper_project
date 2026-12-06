import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  AuthService,
  parseRegistrationBody,
  parseTeacherRegistrationBody,
} from './auth.service';
import {
  readSessionCookie,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  verifySessionToken,
} from '../common/session-token';
import { parseStudentProfileUpdate } from './profile.service';

interface TelegramAuthBody {
  initData?: unknown;
}

function parseTelegramAuthBody(body: unknown): string {
  if (
    typeof body !== 'object' ||
    body === null ||
    !('initData' in body) ||
    typeof body.initData !== 'string' ||
    !body.initData
  ) {
    throw new BadRequestException('Откройте Mini App через Telegram и повторите попытку.');
  }
  return body.initData;
}

function setSessionCookie(response: Response, token: string): void {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  response.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure}`,
  );
}

@Controller('api/auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: TelegramAuthBody,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.authService.login(parseTelegramAuthBody(body));
    setSessionCookie(response, result.token);
    return { profile: result.profile };
  }

  @Post('register')
  @HttpCode(201)
  async register(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (typeof body !== 'object' || body === null || !('initData' in body)) {
      throw new BadRequestException('Откройте Mini App через Telegram и повторите попытку.');
    }
    const initData = parseTelegramAuthBody(body);
    const registration = parseRegistrationBody(body);
    const result = await this.authService.register(initData, registration);
    setSessionCookie(response, result.token);
    return { profile: result.profile };
  }

  @Post('register/teacher')
  @HttpCode(201)
  async registerTeacher(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (typeof body !== 'object' || body === null || !('initData' in body)) {
      throw new BadRequestException('Откройте Mini App через Telegram и повторите попытку.');
    }
    const initData = parseTelegramAuthBody(body);
    const registration = parseTeacherRegistrationBody(body);
    const result = await this.authService.registerTeacher(initData, registration);
    setSessionCookie(response, result.token);
    return { profile: result.profile };
  }

  @Get('me')
  async getProfile(@Req() request: Request) {
    const token = readSessionCookie(request.headers.cookie);
    if (!token) throw new UnauthorizedException('Войдите в аккаунт.');
    const appUserId = verifySessionToken(token);
    return { profile: await this.authService.getProfile(appUserId) };
  }

  @Patch('profile')
  async updateProfile(@Req() request: Request, @Body() body: unknown) {
    const token = readSessionCookie(request.headers.cookie);
    if (!token) throw new UnauthorizedException('Войдите в аккаунт.');
    const update = parseStudentProfileUpdate(body);
    return {
      profile: await this.authService.updateProfile(
        verifySessionToken(token),
        update,
      ),
    };
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) response: Response): void {
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    response.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
    );
  }
}
