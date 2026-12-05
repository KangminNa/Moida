import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  Hocuspocus,
  type onAuthenticatePayload,
  type onLoadDocumentPayload,
  type onStoreDocumentPayload,
} from '@hocuspocus/server';
import { Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { type WebSocket, WebSocketServer } from 'ws';
import * as Y from 'yjs';
import type { Actor } from './actor';
import { DomainError } from './errors';

/** 문서 하나를 연 사람에게 허락된 것 (문서를 가진 모듈이 정한다) */
export interface CollabDoor {
  readonly readOnly: boolean;
  /** 저장해 둔 쓰는 중 상태. 없으면 null (화면이 마지막 판으로 채운다) */
  load(): Promise<Uint8Array | null>;
  /** 쓰는 중 상태와 문서의 meta 칸 (화면이 적는 출발 판 번호 등) */
  store(state: Uint8Array, meta: Readonly<Record<string, unknown>>): Promise<void>;
}

/** 문서를 가진 모듈이 등록하는 열기: 요청자 · 문서 id → 허락. 막으려면 DomainError */
type CollabOpen = (actor: Actor, id: string) => Promise<CollabDoor>;
/** 업그레이드 요청의 요청자 (account가 쿠키로 정한다, 없으면 null). 다른 사이트에서 온 연결은 Forbidden */
type UpgradeActor = (request: IncomingMessage) => Promise<Actor | null>;
/** 연결 하나의 맥락 */
interface CollabContext {
  actor: Actor;
  door?: CollabDoor;
}

// 같이 쓰기 (docs/작업장.md 13장, W2a): 서버 프로세스 안의 웹소켓 길 /api/collab.
// Hocuspocus · ws · yjs를 가져오는 유일한 파일이다 (외부 라이브러리는 platform/base 안에서만, 객체설계 10장).
// 문서 이름은 "<종류>:<id>"이고 종류마다 그 모듈이 열기(registerDocs)를 등록한다. 요청자는 업그레이드 때 쿠키로 한 번 정하고,
// 문서를 열 때마다 등록한 열기가 권한을 본다. 쓰는 중 상태는 2초 묶음(늦어도 10초)으로 저장한다 (판이 아니다).
// 한 서버 프로세스 안에서만 이어진다: 서버를 여럿 띄우면 그때 이 파일만 떼어 낸다 (13.6)
@Injectable()
export class CollabHub implements OnApplicationShutdown {
  static readonly PATH = '/api/collab';
  /** 쓰는 중 상태의 한도 (표의 CHECK와 같다) */
  static readonly STATE_MAX = 2 * 1024 * 1024;
  private readonly logger = new Logger('같이 쓰기');
  private readonly docs = new Map<string, CollabOpen>();
  private readonly hocuspocus = new Hocuspocus<CollabContext>({
    name: 'moida',
    quiet: true,
    debounce: 2000,
    maxDebounce: 10_000,
    onAuthenticate: (data) => this.authenticate(data),
    onLoadDocument: (data) => this.load(data),
    onStoreDocument: (data) => this.store(data),
  });
  private wss: WebSocketServer | null = null;

  /** 문서 종류 하나를 가진 모듈이 한 번 등록한다 */
  registerDocs(kind: string, open: CollabOpen): void {
    if (this.docs.has(kind)) throw new Error(`같이 쓰는 문서 ${kind}는 한 곳만 등록해요`);
    this.docs.set(kind, open);
  }

  /** HTTP 서버에 길을 붙인다 (MoidaApp.api, 듣기 전에) */
  attach(server: HttpServer, actorOf: UpgradeActor): void {
    if (this.wss) throw new Error('같이 쓰기 길은 한 번만 붙여요');
    const wss = new WebSocketServer({ noServer: true, maxPayload: CollabHub.STATE_MAX });
    this.wss = wss;
    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      void this.upgrade(wss, request, socket, head, actorOf);
    });
  }

  /** 내려갈 때: 기다리는 저장을 끝내고 연결을 닫는다 */
  async onApplicationShutdown(): Promise<void> {
    this.hocuspocus.flushPendingStores();
    this.hocuspocus.closeConnections();
    await new Promise<void>((done) => (this.wss ? this.wss.close(() => done()) : done()));
  }

  private async upgrade(
    wss: WebSocketServer,
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    actorOf: UpgradeActor,
  ): Promise<void> {
    if (new URL(request.url ?? '/', 'http://local').pathname !== CollabHub.PATH) {
      socket.destroy();
      return;
    }
    let actor: Actor | null;
    try {
      actor = await actorOf(request);
    } catch (error) {
      CollabHub.refuse(socket, error instanceof DomainError ? error.status : 500);
      return;
    }
    if (!actor) {
      CollabHub.refuse(socket, 401);
      return;
    }
    const known = actor;
    wss.handleUpgrade(request, socket, head, (ws) => this.connect(ws, request, known));
  }

  private connect(ws: WebSocket, request: IncomingMessage, actor: Actor): void {
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers))
      if (typeof value === 'string') headers.set(name, value);
    const web = new Request(`http://local${request.url ?? CollabHub.PATH}`, { headers });
    const client = this.hocuspocus.handleConnection(ws, web, { actor });
    ws.on('message', (data: Buffer) => client.handleMessage(new Uint8Array(data)));
    ws.on('close', (code: number, reason: Buffer) =>
      client.handleClose({ code, reason: reason.toString() }),
    );
    ws.on('error', (error) => this.logger.warn(`연결 오류: ${error.message}`));
  }

  /** 문서 하나를 열 때마다: 등록한 열기가 권한을 정한다. 막히면 화면은 이유(code)를 받는다 */
  private async authenticate(
    data: onAuthenticatePayload<CollabContext>,
  ): Promise<{ door: CollabDoor }> {
    const at = data.documentName.indexOf(':');
    const open = at > 0 ? this.docs.get(data.documentName.slice(0, at)) : undefined;
    if (!open) throw { reason: 'not_found' };
    try {
      const door = await open(data.context.actor, data.documentName.slice(at + 1));
      data.connectionConfig.readOnly = door.readOnly;
      return { door };
    } catch (error) {
      if (error instanceof DomainError) throw { reason: error.code };
      throw error;
    }
  }

  /** 처음 여는 사람의 허락으로 저장해 둔 상태를 불러온다 */
  private async load(data: onLoadDocumentPayload<CollabContext>): Promise<void> {
    const state = await data.context.door?.load();
    if (state && state.byteLength > 0) Y.applyUpdate(data.document, state);
  }

  /** 마지막에 고친 사람의 허락으로 저장한다. 실패는 로그로 (다음 고침에서 다시 저장한다) */
  private async store(data: onStoreDocumentPayload<CollabContext>): Promise<void> {
    const door = data.lastContext?.door;
    if (!door || door.readOnly) return;
    const state = Y.encodeStateAsUpdate(data.document);
    if (state.byteLength > CollabHub.STATE_MAX) {
      data.document.broadcastStateless(JSON.stringify({ error: 'too_long' }));
      return;
    }
    try {
      await door.store(state, data.document.getMap('meta').toJSON());
    } catch (error) {
      this.logger.warn(`${data.documentName} 저장 실패: ${String(error)}`);
    }
  }

  private static refuse(socket: Duplex, status: number): void {
    socket.end(
      `HTTP/1.1 ${status} ${status === 401 ? 'Unauthorized' : 'Forbidden'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
  }
}
