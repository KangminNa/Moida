import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { type RawData, type WebSocket, WebSocketServer } from 'ws';
import type { Actor } from './actor';
import { DomainError } from './errors';

/** 업그레이드 요청의 요청자를 정하는 길 둘 (account가 정한다). 없으면 null, 막으면 DomainError */
export interface UpgradeActors {
  /** 로그인 쿠키 → 주인 (같은 사이트의 화면만) */
  cookie(request: IncomingMessage): Promise<Actor | null>;
  /** Authorization: Bearer 기기 토큰 → 기기 */
  bearer(request: IncomingMessage): Promise<Actor | null>;
}

/** 길 하나가 받은 업그레이드: 요청자를 정한 뒤 넘긴다 */
type UpgradeRoute = (request: IncomingMessage, socket: Duplex, head: Buffer, actor: Actor) => void;

/** JSON 연결 하나 (허브 하나). 보내기는 열려 있을 때만 */
export interface SocketLink {
  readonly actor: Actor;
  send(message: object): boolean;
  close(reason: string): void;
}

/** 연결 하나를 맡는 쪽: 메시지 하나씩 차례로, 닫히면 한 번 */
export interface SocketChannel {
  message(data: Readonly<Record<string, unknown>>): Promise<void>;
  closed(): void;
}

/** JSON 길을 가진 모듈이 등록하는 열기. 막으려면 DomainError (연결을 닫고 까닭을 보낸다) */
type ChannelOpen = (link: SocketLink) => Promise<SocketChannel>;

// 웹소켓 입구 (H1 2026-12-17, docs/허브.md 4장): HTTP 서버의 업그레이드를 경로마다 나눈다.
// ws를 가져오는 곳은 이 파일과 같이 쓰기(CollabHub)뿐이다 (외부 라이브러리는 platform/base 안에서만, 객체설계 10장).
// 길마다 요청자를 정하는 법이 하나다: 같이 쓰기는 쿠키(주인), 허브는 Bearer 기기 토큰. 둘을 섞지 않는다.
// JSON 길(channel)은 20초마다 ping을 보내며 요청자를 다시 확인하고(끊은 기기면 4003), 40초 동안 pong이 없으면 끊는다. 메시지는 연결마다 차례로 처리한다
@Injectable()
export class SocketGate implements OnApplicationShutdown {
  /** 시험은 짧게 (MOIDA_SOCKET_PING_MS) */
  static get PING_MS(): number {
    return Number(process.env.MOIDA_SOCKET_PING_MS) || 20_000;
  }
  /** JSON 메시지 하나의 한도 (코드 화면의 앞뒤 내용이 가장 크다: 256KB씩 둘, O3) */
  static readonly MESSAGE_MAX = 2 * 1024 * 1024;
  private readonly logger = new Logger('웹소켓');
  private readonly routes = new Map<string, { via: keyof UpgradeActors; route: UpgradeRoute }>();
  private readonly servers: WebSocketServer[] = [];
  private actors: UpgradeActors | null = null;

  /** 길 하나 (같이 쓰기처럼 연결을 스스로 다루는 쪽). 경로마다 한 번 */
  route(path: string, via: keyof UpgradeActors, route: UpgradeRoute): void {
    if (this.routes.has(path)) throw new Error(`웹소켓 길 ${path}는 한 곳만 등록해요`);
    this.routes.set(path, { via, route });
  }

  /** JSON 길 하나: 연결마다 open이 맡을 쪽을 만든다 */
  channel(path: string, via: keyof UpgradeActors, open: ChannelOpen): void {
    const wss = new WebSocketServer({ noServer: true, maxPayload: SocketGate.MESSAGE_MAX });
    this.servers.push(wss);
    this.route(path, via, (request, socket, head, actor) =>
      wss.handleUpgrade(request, socket, head, (ws) => {
        const still = async () => (await this.actors?.[via](request)) != null;
        void this.connect(ws, actor, open, still);
      }),
    );
  }

  /** HTTP 서버에 붙인다 (MoidaApp.api, 듣기 전에) */
  attach(server: HttpServer, actors: UpgradeActors): void {
    if (this.actors) throw new Error('웹소켓 입구는 한 번만 붙여요');
    this.actors = actors;
    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      void this.upgrade(request, socket, head);
    });
  }

  async onApplicationShutdown(): Promise<void> {
    for (const wss of this.servers) {
      for (const ws of wss.clients) ws.terminate();
      await new Promise<void>((done) => wss.close(() => done()));
    }
  }

  private async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const path = new URL(request.url ?? '/', 'http://local').pathname;
    const found = this.routes.get(path);
    if (!found || !this.actors) {
      socket.destroy();
      return;
    }
    let actor: Actor | null;
    try {
      actor = await this.actors[found.via](request);
    } catch (error) {
      SocketGate.refuse(socket, error instanceof DomainError ? error.status : 500);
      return;
    }
    if (!actor) {
      SocketGate.refuse(socket, 401);
      return;
    }
    found.route(request, socket, head, actor);
  }

  private async connect(
    ws: WebSocket,
    actor: Actor,
    open: ChannelOpen,
    still: () => Promise<boolean>,
  ): Promise<void> {
    const link: SocketLink = {
      actor,
      send: (message) => {
        if (ws.readyState !== ws.OPEN) return false;
        ws.send(JSON.stringify(message));
        return true;
      },
      close: (reason) => ws.close(4000, reason.slice(0, 120)),
    };
    // 열기를 기다리는 동안 온 메시지도 차례를 지키게 줄을 먼저 만든다
    let queue: Promise<unknown> = Promise.resolve();
    let channel: SocketChannel | null = null;
    let alive = true;
    const pinger = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
      // 연 뒤에 끊은 기기 · 내보낸 팀원의 연결을 닫는다. 확인하지 못했으면(DB 오류) 다음에 다시 본다
      still().then(
        (ok) => {
          if (ok) return;
          link.send({ type: 'refused', code: 'revoked' });
          ws.close(4003, 'revoked');
        },
        (error: unknown) => this.logger.warn(`연결을 다시 확인하지 못했어요: ${String(error)}`),
      );
    }, SocketGate.PING_MS);
    ws.on('pong', () => {
      alive = true;
    });
    ws.on('message', (data: RawData) => {
      queue = queue.then(() => this.deliver(ws, channel, data));
    });
    ws.on('close', () => {
      clearInterval(pinger);
      queue = queue.then(() => channel?.closed());
    });
    ws.on('error', (error) => this.logger.warn(`연결 오류: ${error.message}`));
    queue = queue.then(async () => {
      try {
        channel = await open(link);
      } catch (error) {
        const code = error instanceof DomainError ? error.code : 'error';
        link.send({ type: 'refused', code });
        ws.close(4003, code);
        if (!(error instanceof DomainError)) this.logger.error(`열기 실패: ${String(error)}`);
      }
    });
  }

  private async deliver(ws: WebSocket, channel: SocketChannel | null, data: RawData) {
    if (!channel) return;
    let message: unknown;
    try {
      message = JSON.parse(data.toString());
    } catch {
      ws.close(1003, 'json');
      return;
    }
    if (typeof message !== 'object' || message === null || Array.isArray(message)) {
      ws.close(1003, 'object');
      return;
    }
    try {
      await channel.message(message as Record<string, unknown>);
    } catch (error) {
      // 메시지 하나의 실패는 연결을 끊지 않는다: 허브에 까닭을 돌려준다
      const code = error instanceof DomainError ? error.code : 'error';
      if (!(error instanceof DomainError)) this.logger.error(`메시지 처리 실패: ${String(error)}`);
      if (ws.readyState === ws.OPEN)
        ws.send(JSON.stringify({ type: 'error', code, of: (message as { type?: unknown }).type }));
    }
  }

  static refuse(socket: Duplex, status: number): void {
    socket.end(
      `HTTP/1.1 ${status} ${status === 401 ? 'Unauthorized' : 'Forbidden'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  }
}
