import { Module } from '@nestjs/common';
import { AccountModule } from './modules/account';
import { DriveModule } from './modules/drive';
import { HubModule } from './modules/hub';
import { McpModule } from './modules/mcp';
import { PlatformModule } from './modules/platform';
import { SessionModule } from './modules/session';
import { TaskModule } from './modules/task';
import { VaultModule } from './modules/vault';

// 모듈: platform(공통 기반) · account · vault · task · drive · session · hub · mcp (app · community는 2026-12-05 S9에, search는 2026-12-06에, workshop · calendar는 2026-12-16에 지웠다). 코드가 생긴 모듈만 넣는다.
@Module({
  imports: [
    PlatformModule,
    AccountModule,
    VaultModule,
    TaskModule,
    DriveModule,
    SessionModule,
    HubModule,
    McpModule,
  ],
})
export class AppModule {}
