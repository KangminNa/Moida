import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HandError } from './hands';

// 파일 한 개를 서버와 주고받는다 (H3b, docs/허브.md 8i장). 본문은 웹소켓이 아니라 HTTP로 흘린다:
//   올리기  POST <서버>/api/hub/transfers?script=&name= (x-sha256, 본문 그대로, 100MB까지)
//   받기    GET  <서버>/api/hub/transfers/<id> (X-Sha256을 받은 뒤 맞춰 본다)
// 열쇠는 허브 기기 토큰. 서버가 거절한 까닭은 손의 실패 code로 바꾼다

export const TRANSFER_MAX = 100 * 1024 * 1024;

export interface TransferClient {
  /** 파일 하나를 올리고 서버의 전송 정보를 돌려준다 */
  upload(scriptId: string, real: string, name: string, signal: AbortSignal): Promise<SentFile>;
  /** 전송 하나를 받아 dest에 쓴다 (dest는 아직 없는 임시 파일). 크기를 돌려준다 */
  download(transferId: string, dest: string, signal: AbortSignal): Promise<number>;
}

/** 화면 사진의 정보 (docs/허브.md 5d-3장) */
export type ShotAbout = Readonly<Record<string, string | number | boolean | null>>;

export interface ShotSender {
  /** 사진 한 장을 그 스크립트의 대화에 남긴다 */
  shot(scriptId: string, about: ShotAbout, jpeg: Buffer): Promise<ShotKept>;
}

export interface ShotKept {
  readonly chatId: string;
  /** 후보가 찍었으면 그 후보의 일. 옛 서버는 보내지 않는다 */
  readonly rivalId?: string | null;
}

export interface SentFile {
  readonly transferId: string;
  readonly name: string;
  readonly size: number;
  readonly mime: string;
}

export class HubTransfers implements TransferClient, ShotSender {
  constructor(
    private readonly server: () => string | null,
    private readonly token: () => Promise<string>,
  ) {}

  async upload(scriptId: string, real: string, name: string, signal: AbortSignal) {
    const size = (await stat(real)).size;
    if (size > TRANSFER_MAX) throw new HandError('too_large', `100MB보다 커요 (${size}바이트)`);
    if (size === 0) throw new HandError('not_found', `빈 파일이에요: ${real}`);
    const sha = await HubTransfers.hashOf(real);
    const url = `${this.base()}/api/hub/transfers?script=${encodeURIComponent(scriptId)}&name=${encodeURIComponent(name)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await this.token()}`,
        'content-type': 'application/octet-stream',
        'content-length': String(size),
        'x-sha256': sha,
      },
      body: Readable.toWeb(createReadStream(real)) as ReadableStream,
      duplex: 'half',
      signal,
    } as RequestInit);
    if (!res.ok) throw await HubTransfers.refused(res);
    const body = (await res.json()) as Record<string, unknown>;
    return {
      transferId: String(body.transferId),
      name: String(body.name),
      size: Number(body.size),
      mime: String(body.mime),
    };
  }

  async shot(scriptId: string, about: ShotAbout, jpeg: Buffer) {
    const query = new URLSearchParams({ script: scriptId, about: JSON.stringify(about) });
    const res = await fetch(`${this.base()}/api/hub/page-shots?${query}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await this.token()}`,
        'content-type': 'application/octet-stream',
      },
      body: new Uint8Array(jpeg),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw await HubTransfers.refused(res);
    const { chatId, rivalId } = (await res.json()) as Record<string, unknown>;
    return { chatId: String(chatId), rivalId: typeof rivalId === 'string' ? rivalId : null };
  }

  async download(transferId: string, dest: string, signal: AbortSignal) {
    const res = await fetch(`${this.base()}/api/hub/transfers/${encodeURIComponent(transferId)}`, {
      headers: { authorization: `Bearer ${await this.token()}` },
      signal,
    });
    if (!res.ok || !res.body) throw await HubTransfers.refused(res);
    const want = res.headers.get('x-sha256');
    const hash = createHash('sha256');
    let size = 0;
    const count = new Transform({
      transform(chunk: Buffer, _enc, done) {
        size += chunk.length;
        if (size > TRANSFER_MAX) return done(new HandError('too_large', '100MB보다 커요'));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    try {
      await pipeline(
        Readable.fromWeb(res.body as never),
        count,
        createWriteStream(dest, { flags: 'wx' }),
        { signal },
      );
      if (want && hash.digest('hex') !== want)
        throw new HandError('hash_mismatch', '받은 파일이 서버의 것과 달라요');
    } catch (error) {
      await rm(dest, { force: true });
      throw error;
    }
    return size;
  }

  private base(): string {
    const server = this.server();
    if (!server) throw new HandError('no_hand', '서버에 붙지 않았어요');
    return server.replace(/\/+$/, '');
  }

  static async hashOf(real: string): Promise<string> {
    const hash = createHash('sha256');
    await pipeline(createReadStream(real), hash);
    return hash.digest('hex');
  }

  /** 서버의 거절을 손의 실패로 */
  private static async refused(res: Response): Promise<HandError> {
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const why =
      typeof body.message === 'string' ? body.message : `서버가 거절했어요 (${res.status})`;
    if (res.status === 413) return new HandError('too_large', why);
    if (res.status === 404 || res.status === 409) return new HandError('expired', why);
    if (res.status === 422) return new HandError('hash_mismatch', why);
    return new HandError('out_of_scope', why);
  }
}
