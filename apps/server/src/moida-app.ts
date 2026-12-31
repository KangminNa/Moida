import type { IncomingMessage } from 'node:http';
import type { INestApplication, INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ActorGuard, InstallPolicy, ServerRunnerGateway, SpaceQuery } from './modules/account';
import {
  HostGate,
  type HttpRequest,
  HttpSetup,
  LegacyEnv,
  NoticePushService,
  OutboxWorker,
  type RequestLogSink,
  SocketGate,
  SystemActor,
} from './modules/platform';

/** 서버를 띄우는 방법. 시험은 빈 포트 · 이 컴퓨터 · 조용히 · 신호 훅 없이(한 프로세스에 앱 여럿) */
interface ApiOptions {
  port?: number;
  host?: string;
  /** 요청 로그를 받을 곳 (기본: 서버 로그) */
  log?: RequestLogSink;
  /** Nest의 로그를 끈다 */
  quiet?: boolean;
  /** 종료 신호(SIGTERM)에 내려가는 훅 (기본 켬) */
  signals?: boolean;
}

// 시작 코드 한 곳 (리팩토링 6단계): 서버 · 에이전트 · 명령줄 · API 시험이 같은 길로 Nest 앱을 만든다.
// 만들기 전에 옛 이름의 환경 변수(CAIRN_*)를 새 이름(MOIDA_*)으로 옮긴다 (LegacyEnv, 2026-11-28)
// 시험에서 도는 서버가 운영의 서버와 같은 설정(본문 한도 · 보안 머리글 · 요청 번호 · 요청 로그 · 오류 처리)이어야 해서다.
// biome-ignore lint/complexity/noStaticOnlyClass: 진입점 넷이 같은 시작을 쓰게 하는 한 곳
export class MoidaApp {
  /** HTTP 서버: Nest 앱 + 내려갈 때 훅 + HttpSetup + 듣기 */
  static async api(options: ApiOptions = {}): Promise<INestApplication> {
    LegacyEnv.adopt();
    const app = await NestFactory.create(AppModule, options.quiet ? { logger: false } : {});
    if (options.signals !== false) app.enableShutdownHooks();
    HttpSetup.apply(app, options.log);
    MoidaApp.sockets(app);
    await app.listen(options.port ?? Number(process.env.PORT ?? 4000), options.host ?? '0.0.0.0');
    return app;
  }

  /**
   * 웹소켓 입구 (같이 쓰기 /api/collab 작업장 W2a, 허브 /api/hub H1): Nest를 지나지 않는 업그레이드라 요청자는
   * account ActorGuard가 정한다. 같이 쓰기는 쿠키(주인), 허브는 Bearer 기기 토큰. 기본 도메인의 공간은 HostGate가 적는다
   */
  private static sockets(app: INestApplication): void {
    const guard = app.get(ActorGuard);
    const gate = app.get(HostGate);
    const requestOf = async (incoming: IncomingMessage): Promise<HttpRequest> => ({
      method: 'GET',
      originalUrl: incoming.url,
      headers: incoming.headers,
      query: {},
      ip: incoming.socket.remoteAddress,
      protocol: 'encrypted' in incoming.socket && incoming.socket.encrypted ? 'https' : 'http',
      siteSpaceId: (await gate.siteSpaceId()) ?? undefined,
    });
    app.get(SocketGate).attach(app.getHttpServer(), {
      cookie: async (incoming) => guard.upgradeActor(await requestOf(incoming)),
      bearer: async (incoming) => guard.upgradeDevice(await requestOf(incoming)),
    });
  }

  /** 운영 서버 (main.api.ts): api와, 운영에서만 하는 일 (러너 연결 값 쓰기, 설치 코드 알리기) */
  static async serve(): Promise<void> {
    const started = new Date();
    const app = await MoidaApp.api();
    console.log(`moida api listening on ${await app.getUrl()}`);
    // 갑자기 꺼지기 전의 "컴퓨터 쓰는 중"이 휴대폰 알림을 계속 막지 않게
    await app.get(NoticePushService).restarted(new SystemActor(), started);

    // 서버 러너 · 코드 러너 칸이 스스로 연결할 연결 값을 볼륨에 쓴다 (러너가 없는 배포면 하지 않는다)
    try {
      for (const file of await app.get(ServerRunnerGateway).publish())
        console.log(`러너 연결 값을 썼어요: ${file}`);
    } catch (error) {
      console.error(`러너 연결 값을 쓰지 못했어요: ${(error as Error).message}`);
    }

    // 아직 주인이 없으면 설치 코드를 알려준다 (pnpm install-code로도 볼 수 있음)
    const status = await app.get(SpaceQuery).installStatus(new SystemActor(), null);
    if (!status.installed)
      console.log(
        `설치 코드: ${app.get(InstallPolicy).code()}  (브라우저에서 ${process.env.MOIDA_WEB_URL ?? 'http://localhost:3000'}/install 을 열고 이 코드를 넣으세요)`,
      );
  }

  /** 에이전트 (main.worker.ts): HTTP를 열지 않고 이벤트 넘기기와 반복 · 마감 작업만 */
  static async worker(): Promise<void> {
    LegacyEnv.adopt();
    const app = await NestFactory.createApplicationContext(AppModule);
    app.enableShutdownHooks();
    app.get(OutboxWorker).start();
  }

  /** 명령줄 (main.cli.ts): 오류 · 경고만 로그. 부른 쪽이 끝나면 닫는다 */
  static cli(): Promise<INestApplicationContext> {
    LegacyEnv.adopt();
    return NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  }
}
