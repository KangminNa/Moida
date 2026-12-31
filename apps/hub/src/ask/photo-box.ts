import type { AppMessage } from '../app-message';
import type { RestAnswer } from '../ship/app-pulls';

// 대화에 붙인 사진 (docs/허브.md 5d-9장): 화면이 조각으로 나눠 준 것을 모아 서버에 올리고 결과물의 id를 돌려준다.
// 나눠 받는 까닭: 껍데기(Tauri)는 한 줄에 64KB까지만 넘긴다. 디스크에는 쓰지 않는다

/** 화면이 보낸 것: 사진의 한 조각, 다 보내기 전에 뺌 */
export type PhotoPress =
  | {
      readonly do: 'part';
      readonly id: string;
      readonly n: number;
      /** 마지막 조각의 번호. 순서가 바뀌어 와도 다 왔는지 안다 */
      readonly last: number;
      readonly name: string;
      readonly data: string;
    }
  | { readonly do: 'drop'; readonly id: string };

/** 사진 하나의 결과. output이 있으면 올라갔고 없으면 why가 까닭 */
export interface PhotoView {
  readonly id: string;
  readonly output: string | null;
  readonly why: string | null;
}

export interface ByteSender {
  send(path: string, bytes: Buffer): Promise<RestAnswer>;
}

const PARTS_MAX = 400;
const PART_MAX = 64 * 1024;

export function readPhoto(got: AppMessage): PhotoPress | null {
  const id = got.str('id');
  if (!id || !/^[a-z0-9-]{8,40}$/.test(id)) return null;
  if (got.str('do') === 'drop') return { do: 'drop', id };
  const { n, last } = got.msg;
  const data = got.str('data');
  if (got.str('do') !== 'part' || !data || data.length > PART_MAX) return null;
  if (!Number.isInteger(n) || !Number.isInteger(last)) return null;
  const [at, end] = [Number(n), Number(last)];
  if (at < 0 || at > end || end >= PARTS_MAX) return null;
  return { do: 'part', id, n: at, last: end, name: (got.str('name') ?? '').slice(0, 100), data };
}

export class PhotoBox {
  /** 서버 OutputPolicy.PHOTO_MAX와 같다 */
  static readonly BYTES_MAX = 10 * 1024 * 1024;
  /** 한 번에 모으는 사진. 화면이 새로 그려져 끝까지 오지 않은 것은 오래된 것부터 버린다 */
  private static readonly OPEN_MAX = 8;
  private readonly open = new Map<string, Map<number, Buffer>>();

  constructor(
    private readonly server: ByteSender,
    private readonly tell: (view: PhotoView) => void,
  ) {}

  async press(p: PhotoPress): Promise<void> {
    if (p.do === 'drop') {
      this.open.delete(p.id);
      return;
    }
    const parts = this.open.get(p.id) ?? new Map<number, Buffer>();
    this.open.set(p.id, parts);
    const [oldest] = this.open.keys();
    if (this.open.size > PhotoBox.OPEN_MAX && oldest) this.open.delete(oldest);
    parts.set(p.n, Buffer.from(p.data, 'base64'));
    if (parts.size <= p.last) return;
    this.open.delete(p.id);
    const order = [...parts].sort(([a], [b]) => a - b);
    const bytes = Buffer.concat(order.map(([, part]) => part));
    this.tell({ id: p.id, ...(await this.keep(p.name || 'photo', bytes)) });
  }

  clear(): void {
    this.open.clear();
  }

  private async keep(name: string, bytes: Buffer): Promise<Omit<PhotoView, 'id'>> {
    const no = (why: string) => ({ output: null, why });
    if (bytes.length > PhotoBox.BYTES_MAX) return no('10MB까지 붙일 수 있어요');
    try {
      const path = `/api/outputs/photos?name=${encodeURIComponent(name)}`;
      const { status, body } = await this.server.send(path, bytes);
      if (typeof body.id === 'string' && status < 300) return { output: body.id, why: null };
      if (status === 404) return no('서버를 새 버전으로 올리면 사진을 붙일 수 있어요');
      return no(typeof body.message === 'string' ? body.message : '서버가 사진을 받지 않았어요');
    } catch {
      return no('서버에 닿지 않아 사진을 올리지 못했어요');
    }
  }
}
