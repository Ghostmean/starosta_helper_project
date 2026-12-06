import { basename, join, resolve } from 'node:path';
import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { AdminModule } from './admin/admin.module';
import { AttendanceModule } from './attendance/attendance.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { ScheduleModule } from './schedule/schedule.module';
import { TelegramModule } from './telegram/telegram.module';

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
    AdminModule,
    AttendanceModule,
    AuthModule,
    HealthModule,
    ScheduleModule,
    TelegramModule,
  ],
})
export class AppModule {}
