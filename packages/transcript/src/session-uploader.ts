import { createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { zstdDecompressSync } from 'node:zlib';
import type { PushedFiles } from './pushed-files';
import type { SessionFile } from './session-files';

/** 도구 하나의 답: 값 · 거절({ code, message, reason?, expected?, fields? }) */
export type PushReply =
  | { value: Record<string, unknown> }
  | { refused: { code: string; message: string; [key: string]: unknown } };

/** session_push를 부르는 곳 (CLI는 세션 기기, 허브 앱은 허브 기기의 토큰으로 /mcp) */
export interface PushCaller {
  call(tool: string, args: object): Promise<PushReply>;
}

/** 파일 하나를 보내지 못함. 문구는 화면에 그대로 */
export class UploadFailed extends Error {}

/** 세션 파일의 원본 바이트 (압축본은 풀어서) */
class SessionBytes {
  private constructor(
    readonly length: number,
    readonly read: (from: number, size: number) => Promise<Buffer>,
    readonly close: () => Promise<void>,
  ) {}

  static async open(file: SessionFile): Promise<SessionBytes> {
    if (file.path.endsWith('.zst')) {
      // Codex의 압축본은 끝난 세션이라 작다: 풀어서 메모리에 둔다
      const all = zstdDecompressSync(await readFile(file.path));
      return new SessionBytes(
        all.length,
        async (from, size) => all.subarray(from, from + size),
        async () => {},
      );
    }
    const handle = await open(file.path, 'r');
    const length = (await handle.stat()).size;
    return new SessionBytes(
      length,
      async (from, size) => {
        const buffer = Buffer.alloc(Math.min(size, length - from));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
        return buffer.subarray(0, bytesRead);
      },
      () => handle.close(),
    );
  }
}

// 세션 파일 하나를 session_push로 이어 보낸다 (S1e, docs/세션.md 5장).
// 보낸 자리(PushedFiles)부터 256KB씩 차례로 보내고, 서버의 답(toByte)을 다음 자리로 삼는다.
// 서버가 다른 자리를 말하면(409 session_gap) expected부터 다시 (두 번까지). 제목은 바뀌었을 때만 싣는다.
export class SessionUploader {
  /** 조각 하나의 원본 바이트 (서버의 SessionPushInput.CHUNK_MAX) */
  static readonly CHUNK = 256 * 1024;
  private static readonly REALIGN_MAX = 2;
  /** 제목을 모르는 옛 서버: 그 뒤로는 제목 없이 보낸다 */
  private titlesOff = false;
  /** 저장소를 모르는 옛 서버: 그 뒤로는 저장소 없이 보낸다 */
  private reposOff = false;

  constructor(
    private readonly mcp: PushCaller,
    private readonly pushed: PushedFiles,
    /** 옛 서버라 제목을 빼고 보낼 때 한 번 */
    private readonly onTitlesOff: () => void,
    /** 세션을 연 폴더의 저장소 (github.com/owner/name). 모르면 null */
    private readonly repoOf: (file: SessionFile) => string | null = () => null,
  ) {}

  /** 보내고 무엇을 했는지: new(처음) · resumed(이어 보냄) · same(보낼 것 없음) */
  async push(file: SessionFile, title: string | null): Promise<'new' | 'resumed' | 'same'> {
    const before = this.pushed.get(file);
    const bytes = await SessionBytes.open(file);
    try {
      let from = before && before.sent <= bytes.length ? before.sent : 0;
      let titleDue = title !== null && before?.title !== title && !this.titlesOff;
      const remember = () =>
        this.pushed.put(file, {
          size: file.bytes,
          mtime: file.mtime.getTime(),
          sent: from,
          title: titleDue ? (before?.title ?? null) : title,
        });
      if (from >= bytes.length && !titleDue) {
        remember();
        return 'same';
      }
      let repo = this.reposOff ? null : this.repoOf(file);
      let realigned = 0;
      while (from < bytes.length || titleDue) {
        const data = await bytes.read(from, SessionUploader.CHUNK);
        const reply = await this.mcp.call('session_push', {
          request_id: SessionUploader.requestId(file, from, data, titleDue ? title : null, repo),
          tool: file.tool,
          file_key: file.key,
          from_byte: from,
          data: data.toString('base64'),
          ...(titleDue ? { title } : {}),
          ...(repo ? { repo } : {}),
        });
        if ('refused' in reply) {
          const r = reply.refused;
          const fields = (r.fields ?? {}) as Record<string, unknown>;
          if (titleDue && r.code === 'invalid_request' && 'title' in fields) {
            this.titlesOff = true;
            titleDue = false;
            this.onTitlesOff();
            continue;
          }
          if (repo && r.code === 'invalid_request' && 'repo' in fields) {
            this.reposOff = true;
            repo = null;
            continue;
          }
          const expected = typeof r.expected === 'number' ? r.expected : null;
          if (r.reason === 'session_gap' && expected !== null) {
            if (expected > bytes.length)
              throw new UploadFailed('서버가 이 파일보다 더 받았어요 (파일이 다시 써짐)');
            if (realigned++ < SessionUploader.REALIGN_MAX) {
              from = expected;
              continue;
            }
          }
          throw new UploadFailed(r.message || r.code);
        }
        const to = Number(reply.value.toByte);
        if (!Number.isFinite(to) || (data.length > 0 && to <= from))
          throw new UploadFailed('서버의 답에 받은 자리가 없어요');
        from = to;
        titleDue = false;
        remember();
      }
      return before ? 'resumed' : 'new';
    } finally {
      await bytes.close();
    }
  }

  /** 같은 조각은 같은 id (끊겨 다시 보내도 서버가 처음 답을 준다) */
  private static requestId(
    file: SessionFile,
    from: number,
    data: Buffer,
    title: string | null,
    repo: string | null,
  ): string {
    const hash = createHash('sha256');
    for (const part of [file.tool, file.key, String(from), title ?? '']) hash.update(`${part}\0`);
    if (repo) hash.update(`repo:${repo}\0`);
    return `push-${hash.update(data).digest('hex')}`;
  }
}
