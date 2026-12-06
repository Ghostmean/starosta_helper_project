import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [DatabaseModule, ScheduleModule],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
