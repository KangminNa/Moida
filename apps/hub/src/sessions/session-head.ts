import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { zstdDecompressSync } from 'node:zlib';

/** 세션 파일(.jsonl · .jsonl.zst)의 앞부분에서 찾는다. 큰 파일도 찾을 때까지만 읽는다 */
// biome-ignore lint/complexity/noStaticOnlyClass: 파일을 앞에서 읽는 한 곳
export class SessionHead {
  /** Claude Code는 첫 줄들이 길 수 있다 (파일 되돌리기 기록) */
  private static readonly MAX = 4 * 1024 * 1024;
  private static readonly CHUNK = 64 * 1024;
  private static readonly ZST_MAX = 64 * 1024 * 1024;

  /** 온전한 줄들을 앞에서부터 pick에 준다. 처음으로 찾은 것. 없거나 읽지 못하면 null */
  static find<T>(path: string, pick: (lines: readonly string[]) => T | null): T | null {
    try {
      if (path.endsWith('.zst')) {
        const all = zstdDecompressSync(readFileSync(path), {
          maxOutputLength: SessionHead.ZST_MAX,
        });
        return pick(all.toString('utf8').split('\n'));
      }
      const fd = openSync(path, 'r');
      try {
        const chunk = Buffer.alloc(SessionHead.CHUNK);
        const parts: Buffer[] = [];
        for (let at = 0; at < SessionHead.MAX; ) {
          const n = readSync(fd, chunk, 0, chunk.length, at);
          if (n === 0) return pick(Buffer.concat(parts).toString('utf8').split('\n'));
          at += n;
          const end = chunk.subarray(0, n).lastIndexOf(10);
          if (end < 0) {
            parts.push(Buffer.from(chunk.subarray(0, n)));
            continue;
          }
          const text = Buffer.concat([...parts, chunk.subarray(0, end)]).toString('utf8');
          const found = pick(text.split('\n'));
          if (found !== null) return found;
          parts.splice(0, parts.length, Buffer.from(chunk.subarray(end + 1, n)));
        }
        return null;
      } finally {
        closeSync(fd);
      }
    } catch {
      return null;
    }
  }
}
