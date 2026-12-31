import { relative, sep } from 'node:path';
import type { LiveSize } from './live-page';
import type { LiveBusy } from './live-work';
import { type Problem, type ProblemState, titleOf, whenOf } from './problem';

export interface ProblemView {
  readonly id: number;
  readonly title: string;
  /** 브라우저가 낸 글 그대로 */
  readonly text: string;
  /** 가까운 자리부터. 보고 있는 작업의 폴더에서 본 경로 */
  readonly places: readonly { readonly file: string; readonly line: number | null }[];
  readonly when: string | null;
  readonly path: string;
  readonly count: number;
  readonly at: string;
  readonly state: ProblemState;
  readonly why: string | null;
  readonly stuck: string | null;
  readonly before: string | null;
  readonly after: string | null;
}

/** 앱 화면의 "브라우저" 탭. 화면은 따로 흘려보낸다 (LiveFrame) */
export interface LiveView {
  readonly chatId: string;
  readonly copy: string | null;
  /** 이 작업의 개발 서버가 켜져 있다 */
  readonly ready: boolean;
  readonly open: boolean;
  readonly url: string | null;
  readonly size: LiveSize;
  readonly busy: LiveBusy | null;
  readonly error: string | null;
  readonly dialog: { readonly type: string; readonly message: string } | null;
  readonly problems: readonly ProblemView[];
}

/** 저장소의 어느 줄인지. 읽는 쪽의 폴더에서 본 경로 */
const placesIn = (problem: Problem, folder: string) =>
  problem.places.map(({ file, line }) => ({
    file: relative(folder, file).split(sep).join('/'),
    line,
  }));

export function problemRow(p: Problem, folder: string): ProblemView {
  return {
    ...{ id: p.id, title: titleOf(p), text: p.text, places: placesIn(p, folder) },
    ...{ when: whenOf(p.steps), path: p.path, count: p.count, at: p.at, state: p.state },
    ...{ why: p.why, stuck: p.stuck, before: p.before, after: p.after },
  };
}

/** Moda에게 주는 문제 하나 */
export function problemLine(p: Problem, folder: string) {
  const where = placesIn(p, folder).map((w) => (w.line ? `${w.file}:${w.line}` : w.file));
  const when = whenOf(p.steps);
  return {
    id: p.id,
    what: p.text,
    where,
    when: when === null ? `${p.path}을 열면` : `${p.path}에서 "${when}" 뒤에`,
    times: p.count,
    state: p.state,
    ...(p.why ? { why: p.why } : {}),
    ...(p.stuck ? { stuck: p.stuck } : {}),
  };
}
