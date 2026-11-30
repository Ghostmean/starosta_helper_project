import { basename, join, resolve } from 'node:path';
import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { HealthController } from './health.controller';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DatabaseService } from './database.service';
import { ScheduleController } from './schedule.controller';
import { ScheduleService } from './schedule.service';
import { TelegramBotService } from './telegram-bot.service';

const projectDirectory =
  basename(process.cwd()).toLowerCase() === 'backend'
    ? resolve(process.cwd(), '..')
    : process.cwd();
const frontendDirectory = process.env.FRONTEND_DIST ?? join(projectDirectory, 'frontend', 'dist');

@Module({
  imports: [
    ServeStaticModule.forRoot({
      rootPath: frontendDirectory,
      exclude: ['/api/{*any}'],
    }),
  ],
  controllers: [
    HealthController,
    AdminController,
    AttendanceController,
    AuthController,
    ScheduleController,
  ],
  providers: [
    AdminService,
    AttendanceService,
    DatabaseService,
    AuthService,
    ScheduleService,
    TelegramBotService,
  ],
})
export class AppModule {}
