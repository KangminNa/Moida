import { Module, type OnModuleInit } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  BlobStore,
  EventCatalog,
  HostGate,
  MemberDirectory,
  PasswordHasher,
  SecretBox,
  SecretRotation,
} from '../platform';
import events from './account.events.json';
import { AccountNotices } from './account-notices';
import { AccountSecurity } from './account-security';
import { AccountSettings } from './account-settings';
import { DeviceController } from './device/device.api';
import { DeviceQuery } from './device/device.query';
import { DeviceService } from './device/device.service';
import { OAuthController } from './device/oauth.api';
import { ServerRunnerGateway } from './device/server-runner.gateway';
import { ServerRunnerPolicy } from './device/server-runner.policy';
import { ActorGuard } from './guard/actor.guard';
import { MemberController } from './member/member.api';
import { MemberQuery } from './member/member.query';
import { MemberService } from './member/member.service';
import { OidcController } from './oidc/oidc.api';
import { OidcQuery } from './oidc/oidc.query';
import { OidcService } from './oidc/oidc.service';
import { OidcClient } from './oidc/oidc-client.policy';
import { ExternalLoginController } from './owner/external-login.api';
import { ExternalLoginQuery } from './owner/external-login.query';
import { LoginController } from './owner/login.api';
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
import { TermsController } from './terms/terms.api';
import { TermsQuery } from './terms/terms.query';
import { TermsService } from './terms/terms.service';

// 블로그 공간, 주인(아이디·비밀번호 로그인 + 로그인 플러그인으로 연결한 외부 계정), 회원(메일 코드, 작업장 W1a), 기기(MCP OAuth). 모든 요청의 요청자는 여기의 Guard가 정한다.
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
    {
      // Penpot 로그인 (작업장 W2c): 주소는 MOIDA_PENPOT_URL, 비밀은 서버 키에서. 없으면 OIDC는 닫혀 있다
      provide: OidcClient,
      useFactory: (box: SecretBox) => OidcClient.fromEnv(box, process.env),
      inject: [SecretBox],
    },
    { provide: PasswordHasher, useValue: new PasswordHasher() },
    { provide: PasswordPolicy, useValue: new PasswordPolicy() },
    SpaceQuery,
    SpaceService,
    OwnerQuery,
    ExternalLoginQuery,
    OwnerService,
    OwnerMailService,
    DeviceQuery,
    DeviceService,
    TermsQuery,
    TermsService,
    MemberQuery,
    MemberService,
    OidcQuery,
    OidcService,
    ActorGuard,
    { provide: APP_GUARD, useExisting: ActorGuard },
  ],
  controllers: [
    InstallController,
    SpaceController,
    LoginController,
    OwnerMailController,
    ExternalLoginController,
    OAuthController,
    DeviceController,
    MemberController,
    TermsController,
    OidcController,
  ],
  exports: [
    InstallPolicy,
    OidcClient,
    SpaceQuery,
    OwnerService,
    DeviceQuery,
    ServerRunnerGateway,
    ActorGuard,
  ],
})
export class AccountModule implements OnModuleInit {
  constructor(
    private readonly blobs: BlobStore,
    private readonly spaces: SpaceQuery,
    private readonly gate: HostGate,
    private readonly directory: MemberDirectory,
    private readonly rotation: SecretRotation,
    private readonly oidc: OidcService,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('account', events);
    // 로고가 가리키는 파일: 쓰는 동안 platform이 지우지 않게
    this.blobs.registerUse(['account.spaces.logo_blob_hash'], (actor, hashes) =>
      this.spaces.usedBlobs(actor, hashes),
    );
    // 기본 도메인 (스토어 3-0): 사이트 주소의 호스트는 앱 도메인으로 치지 않는다
    this.gate.registerSite(async (actor) => {
      const space = await this.spaces.info(actor);
      return [space.siteUrl, space.spaceId];
    });
    // 회원 주소록 (작업장 W1a): search가 구독 메일 · 내 정보에서 부르는 쪽 트랜잭션으로 읽는다
    this.directory.register({ profiles: (sql, ids) => MemberQuery.profiles(sql, ids) });
    // OIDC 서명 키 (작업장 W2c): 서버 키를 바꾸면 개인 키를 새 키로 다시 잠근다
    this.rotation.register('OIDC 서명 키', (actor) => this.oidc.resealKeys(actor));
  }
}
