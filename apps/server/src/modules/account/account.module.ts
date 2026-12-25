import { Module, type OnModuleInit } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  BlobStore,
  CoreWorkers,
  EventCatalog,
  HostGate,
  PasswordHasher,
  SecretBox,
  TeamPeople,
} from '../platform';
import events from './account.events.json';
import { AccountNotices } from './account-notices';
import { AccountSecurity } from './account-security';
import { AccountSettings } from './account-settings';
import { DeviceController } from './device/device.api';
import { DeviceQuery } from './device/device.query';
import { DeviceService } from './device/device.service';
import { MemberDevicesHandler } from './device/member-devices.handler';
import { OAuthController } from './device/oauth.api';
import { ServerRunnerGateway } from './device/server-runner.gateway';
import { ServerRunnerPolicy } from './device/server-runner.policy';
import { ActorGuard } from './guard/actor.guard';
import { EnterTicketController } from './owner/enter-ticket.api';
import { EnterTicketService } from './owner/enter-ticket.service';
import { ExternalLoginController } from './owner/external-login.api';
import { ExternalLoginQuery } from './owner/external-login.query';
import { LoginController } from './owner/login.api';
import { LoginPurgeJob } from './owner/login-purge.job';
import { LoginPurgeService } from './owner/login-purge.service';
import { MemberController } from './owner/member.api';
import { MemberQuery } from './owner/member.query';
import { MemberService } from './owner/member.service';
import { OwnerQuery } from './owner/owner.query';
import { OwnerService } from './owner/owner.service';
import { OwnerMailController } from './owner/owner-mail.api';
import { OwnerMailService } from './owner/owner-mail.service';
import { PasswordPolicy } from './owner/password.policy';
import { InstallController } from './space/install.api';
import { InstallPolicy } from './space/install.policy';
import { SpaceController } from './space/space.api';
import { SpaceQuery } from './space/space.query';
import { SpaceService } from './space/space.service';

// 공간, 주인(아이디·비밀번호 로그인 + 로그인 플러그인으로 연결한 외부 계정), 기기(MCP OAuth). 모든 요청의 요청자는 여기의 Guard가 정한다.
@Module({
  providers: [
    AccountNotices,
    AccountSettings,
    AccountSecurity,
    {
      provide: InstallPolicy,
      useFactory: (box: SecretBox) => new InstallPolicy(box),
      inject: [SecretBox],
    },
    {
      provide: ServerRunnerPolicy,
      useFactory: (box: SecretBox) => new ServerRunnerPolicy(box),
      inject: [SecretBox],
    },
    {
      // 서버 러너 · 코드 러너 칸의 연결 값을 쓸 파일. 러너를 두지 않는 배포와 테스트에는 없다
      provide: ServerRunnerGateway,
      useFactory: (policy: ServerRunnerPolicy) =>
        new ServerRunnerGateway(
          policy,
          process.env.MOIDA_RUNNER_PAIRING_FILE?.trim() || null,
          process.env.MOIDA_CODE_PAIRING_FILE?.trim() || null,
        ),
      inject: [ServerRunnerPolicy],
    },
    { provide: PasswordHasher, useValue: new PasswordHasher() },
    { provide: PasswordPolicy, useValue: new PasswordPolicy() },
    SpaceQuery,
    SpaceService,
    OwnerQuery,
    ExternalLoginQuery,
    OwnerService,
    EnterTicketService,
    MemberQuery,
    MemberService,
    OwnerMailService,
    LoginPurgeService,
    LoginPurgeJob,
    DeviceQuery,
    DeviceService,
    MemberDevicesHandler,
    ActorGuard,
    { provide: APP_GUARD, useExisting: ActorGuard },
  ],
  controllers: [
    InstallController,
    SpaceController,
    LoginController,
    MemberController,
    OwnerMailController,
    ExternalLoginController,
    EnterTicketController,
    OAuthController,
    DeviceController,
  ],
  exports: [InstallPolicy, SpaceQuery, OwnerService, DeviceQuery, ServerRunnerGateway, ActorGuard],
})
export class AccountModule implements OnModuleInit {
  constructor(
    private readonly blobs: BlobStore,
    private readonly spaces: SpaceQuery,
    private readonly gate: HostGate,
    private readonly workers: CoreWorkers,
    private readonly memberDevices: MemberDevicesHandler,
    private readonly people: TeamPeople,
    private readonly members: MemberQuery,
    private readonly loginPurge: LoginPurgeJob,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('account', events);
    // 세션에 붙일 사람의 이름 (A1)
    this.people.register(this.members);
    // 내보낸 팀원의 기기 끊기 (O5a)
    this.workers.on(MemberDevicesHandler.TOPIC, this.memberDevices);
    this.workers.every(this.loginPurge, LoginPurgeJob.EVERY_MS);
    // 로고가 가리키는 파일: 쓰는 동안 platform이 지우지 않게
    this.blobs.registerUse(['account.spaces.logo_blob_hash'], (actor, hashes) =>
      this.spaces.usedBlobs(actor, hashes),
    );
    // 기본 도메인 (스토어 3-0): 사이트 주소의 호스트는 앱 도메인으로 치지 않는다
    this.gate.registerSite(async (actor) => {
      const space = await this.spaces.info(actor);
      return [space.siteUrl, space.spaceId];
    });
  }
}
