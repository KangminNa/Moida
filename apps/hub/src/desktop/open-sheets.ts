import { RoutineBook } from '../routine-book';
import { FlightSheet } from './flight-sheet';

/** 앱 화면의 "배운 순서" (docs/허브.md 5m-2장). 사람 이름과 글은 없다 */
export interface SheetsView {
  readonly items: readonly {
    readonly id: string;
    /** 앱 이름이나 사이트 */
    readonly where: string;
    readonly feature: string;
    /** 비어 있으면 아직 해낸 적이 없다 */
    readonly steps: readonly string[];
    readonly stuck: readonly string[];
    /** 이 순서로 해낸 수 */
    readonly ok: number;
  }[];
}

const SHOWN_MAX = 30;

export function sheetsView(book: RoutineBook): SheetsView {
  return {
    // 사람이 보여 준 것은 자동화 화면에 있다 (teach-view.ts)
    items: book.list
      .filter((r) => !r.taught)
      .slice(0, SHOWN_MAX)
      .map((r) => ({
        id: RoutineBook.id(r),
        where: r.app || r.site,
        feature: r.feature,
        steps: r.steps.map(FlightSheet.word),
        stuck: (r.stuck ?? []).map(FlightSheet.trouble),
        ok: r.ok,
      })),
  };
}
