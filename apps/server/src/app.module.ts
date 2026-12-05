import { Module } from '@nestjs/common';
import { AccountModule } from './modules/account';
import { McpModule } from './modules/mcp';
import { PlatformModule } from './modules/platform';
import { SearchModule } from './modules/search';
import { TaskModule } from './modules/task';
import { VaultModule } from './modules/vault';
import { WorkshopModule } from './modules/workshop';

// 모듈: platform(공통 기반) · account · vault · task · search · mcp (app · community는 2026-12-05 S9에 지웠다). 코드가 생긴 모듈만 넣는다.
@Module({
  imports: [
    PlatformModule,
    AccountModule,
    VaultModule,
    TaskModule,
    SearchModule,
    WorkshopModule,
    McpModule,
  ],
})
export class AppModule {}
