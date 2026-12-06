import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ProfileModule } from './profile.module';

@Module({
  imports: [DatabaseModule, ProfileModule, ScheduleModule],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
