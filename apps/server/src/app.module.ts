import { Module } from '@nestjs/common';
import { AccountModule } from './modules/account';
import { AppsModule } from './modules/app';
import { CommunityModule } from './modules/community';
import { McpModule } from './modules/mcp';
import { PlatformModule } from './modules/platform';
import { SearchModule } from './modules/search';
import { TaskModule } from './modules/task';
import { VaultModule } from './modules/vault';

// 모듈: platform(공통 기반) · account · vault · app · task · community · search · mcp. 코드가 생긴 모듈만 넣는다.
@Module({
  imports: [
    PlatformModule,
    AccountModule,
    VaultModule,
    AppsModule,
    TaskModule,
    CommunityModule,
    SearchModule,
    McpModule,
  ],
})
export class AppModule {}
