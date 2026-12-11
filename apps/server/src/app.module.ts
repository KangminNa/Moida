import { Module } from '@nestjs/common';
import { AccountModule } from './modules/account';
import { CalendarModule } from './modules/calendar';
import { DriveModule } from './modules/drive';
import { McpModule } from './modules/mcp';
import { PlatformModule } from './modules/platform';
import { TaskModule } from './modules/task';
import { VaultModule } from './modules/vault';
import { WorkshopModule } from './modules/workshop';

// 모듈: platform(공통 기반) · account · vault · task · workshop · calendar · drive · mcp (app · community는 2026-12-05 S9에, search는 2026-12-06에 지웠다). 코드가 생긴 모듈만 넣는다.
@Module({
  imports: [
    PlatformModule,
    AccountModule,
    VaultModule,
    TaskModule,
    WorkshopModule,
    CalendarModule,
    DriveModule,
    McpModule,
  ],
})
export class AppModule {}
