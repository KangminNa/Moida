import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';

/** zip에 넣을 파일 하나: 글자 · 바이트는 바로, 큰 파일은 열 때 흘려 읽는다 (size는 미리 아는 크기, 다르면 멈춘다) */
export interface ZipPart {
  readonly path: string;
  readonly content: string | Buffer | { readonly size: number; open(): Promise<Readable> };
}

// 흘려 쓰는 zip (2026-12-06, 작업장 W4d 내보내기). ZipFile은 메모리에 통째로 만들어 큰 묶음(파일 수백 MB)에
// 맞지 않는다. 여기서는 파일마다 머리 → 내용 → 뒤 표시(data descriptor: CRC · 크기)를 차례로 내보내 메모리에 파일 하나도 올리지 않는다.
// 압축하지 않는다(store): 넣는 것이 대부분 PNG · 썸네일이라 이미 줄어 있다. ZIP64가 없어 전체 4GB 아래만 (부르는 쪽이 한도를 둔다)
export class ZipStream {
  /** 1980-01-01 00:00 (ZipFile과 같다) */
  private static readonly DOS_TIME = 0x0021_0000;
  /** 일반 플래그: 3번 비트 뒤 표시 + 11번 비트 이름 UTF-8 */
  private static readonly FLAGS = 0x0808;
  private static readonly LIMIT = 0xffff_ffff;
  /** ZIP64가 없어 파일 수도 65535개까지 */
  private static readonly ENTRIES_MAX = 0xffff;

  /** 파일들을 차례로 담은 zip 흐름. 같은 경로 · 크기가 어긋나면 흐름이 오류로 끝난다 */
  static of(parts: readonly ZipPart[]): Readable {
    return Readable.from(ZipStream.chunks(parts), { objectMode: false });
  }

  /** 미리 세는 zip의 크기 (Content-Length): 머리 · 이름 · 내용 · 뒤 표시 · 목록 · 끝 */
  static sizeOf(parts: readonly ZipPart[]): number {
    let total = 22;
    for (const p of parts) {
      const name = Buffer.byteLength(p.path, 'utf8');
      total += 30 + name + ZipStream.lengthOf(p) + 16 + 46 + name;
    }
    return total;
  }

  /** 파일 하나의 내용 크기 */
  static lengthOf(part: ZipPart): number {
    const c = part.content;
    if (typeof c === 'string') return Buffer.byteLength(c, 'utf8');
    return Buffer.isBuffer(c) ? c.length : c.size;
  }

  private static async *chunks(parts: readonly ZipPart[]): AsyncGenerator<Buffer> {
    if (parts.length > ZipStream.ENTRIES_MAX)
      throw new Error(`zip에 넣을 파일이 ${ZipStream.ENTRIES_MAX}개를 넘어요`);
    const seen = new Set<string>();
    const centrals: Buffer[] = [];
    let offset = 0;
    for (const part of parts) {
      if (seen.has(part.path)) throw new Error(`zip에 같은 경로가 둘이에요: ${part.path}`);
      seen.add(part.path);
      const name = Buffer.from(part.path, 'utf8');
      const local = ZipStream.header(0x04034b50, 30);
      local.writeUInt16LE(name.length, 26);
      yield local;
      yield name;
      let crc = 0;
      let size = 0;
      for await (const chunk of ZipStream.body(part)) {
        crc = crc32(chunk, crc);
        size += chunk.length;
        yield chunk;
      }
      if (size !== ZipStream.lengthOf(part))
        throw new Error(`zip에 넣은 파일의 크기가 달라요: ${part.path}`);
      const tail = Buffer.alloc(16);
      tail.writeUInt32LE(0x08074b50, 0);
      tail.writeUInt32LE(crc >>> 0, 4);
      tail.writeUInt32LE(size, 8);
      tail.writeUInt32LE(size, 12);
      yield tail;
      const central = ZipStream.header(0x02014b50, 46, 2);
      central.writeUInt32LE(crc >>> 0, 16);
      central.writeUInt32LE(size, 20);
      central.writeUInt32LE(size, 24);
      central.writeUInt16LE(name.length, 28);
      central.writeUInt32LE(offset, 42);
      centrals.push(central, name);
      offset += 30 + name.length + size + 16;
      if (offset > ZipStream.LIMIT) throw new Error('zip이 4GB를 넘어요');
    }
    const directory = Buffer.concat(centrals);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(parts.length, 8);
    end.writeUInt16LE(parts.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    yield directory;
    yield end;
  }

  /** 머리 하나: 서명 · 버전 · 플래그 · store · 시각까지 (shift: 중앙 목록은 "만든 버전" 칸이 하나 더 앞에 있다) */
  private static header(signature: number, length: number, shift = 0): Buffer {
    const b = Buffer.alloc(length);
    b.writeUInt32LE(signature, 0);
    if (shift) b.writeUInt16LE(20, 4);
    b.writeUInt16LE(20, 4 + shift);
    b.writeUInt16LE(ZipStream.FLAGS, 6 + shift);
    b.writeUInt16LE(0, 8 + shift);
    b.writeUInt32LE(ZipStream.DOS_TIME, 10 + shift);
    return b;
  }

  private static async *body(part: ZipPart): AsyncGenerator<Buffer> {
    const c = part.content;
    if (typeof c === 'string') yield Buffer.from(c, 'utf8');
    else if (Buffer.isBuffer(c)) yield c;
    else for await (const chunk of await c.open()) yield chunk as Buffer;
  }
}
