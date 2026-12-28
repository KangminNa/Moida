import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DeskSeat, SeatSide } from './desk-seat';

const SIDES: readonly SeatSide[] = ['off', 'left', 'right', 'second'];

const read = (raw: unknown): SeatSide | null => SIDES.find((s) => s === raw) ?? null;

/** 앱 화면의 Moda 자리 (core → 앱 seat) */
export interface SeatView {
  readonly side: SeatSide;
}

/** 이 컴퓨터의 Moda 자리 설정 (docs/허브.md 5i-2장). 사람이 앱에서만 고른다: 서버 · 웹은 바꾸지 못한다 */
export class SeatChoice {
  private readonly path: string;
  side: SeatSide;

  constructor(
    hubHome: string,
    private readonly changed: (view: SeatView) => void,
  ) {
    this.path = join(hubHome, 'hub-seat.json');
    this.side = this.saved();
  }

  show(): void {
    this.changed({ side: this.side });
  }

  /** 바꾸면 옮겨 둔 창은 바로 돌려놓는다. 모르는 값은 버린다 */
  set(raw: string | null, seat: DeskSeat): void {
    const side = read(raw);
    if (!side) return;
    this.side = side;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify({ side }));
    void seat.leaveAll();
    this.show();
  }

  private saved(): SeatSide {
    try {
      return read((JSON.parse(readFileSync(this.path, 'utf8')) as SeatView).side) ?? 'right';
    } catch {
      return 'right';
    }
  }
}
