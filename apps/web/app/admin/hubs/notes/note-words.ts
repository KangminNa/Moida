import { DID_WHY } from '../../../_hub/did-why.ts';
import type { AppFeature, AppNote, AppOutcome } from '../../../_hub/types';

const OS_LABEL = { windows: 'Windows', macos: 'macOS', linux: 'Linux' } as const;

type Place = Pick<AppNote, 'os' | 'app' | 'site'>;

/** 표시와 단추에 쓰는 것: 앱 전체의 사용법과 기능 카드가 같이 갖는다 */
export type NoteState = Pick<
  AppNote,
  'disabled' | 'shaky' | 'live' | 'pinned' | 'newer' | 'revision'
>;

export type FeatureText = Pick<AppFeature, 'when' | 'steps' | 'done'>;

/** 앱 · 사이트마다 묶는다. 앱 전체의 글이 없어도 기능이나 해 본 일이 있으면 보인다 */
export function notePlaces(
  notes: readonly AppNote[],
  features: readonly AppFeature[],
  outcomes: readonly AppOutcome[] = [],
) {
  const key = (p: Place) => `${p.site ?? p.app} ${p.os ?? ''}`;
  const all = new Map([...notes, ...features, ...outcomes].map((p) => [key(p), p as Place]));
  return [...all]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, p]) => ({
      key: k,
      name: noteName(p),
      where: notePlace(p),
      note: notes.find((n) => key(n) === k) ?? null,
      features: features.filter((f) => key(f) === k),
      outcome: outcomes.find((o) => key(o) === k) ?? null,
    }));
}

/** 앱 이름이나 사이트 */
export function noteName(note: Place): string {
  return note.site ?? note.app ?? '';
}

/** 어디의 사용법인가: 사이트는 어느 컴퓨터에서나 하나 */
export function notePlace(note: Place): string {
  return note.os === null ? '사이트' : OS_LABEL[note.os as keyof typeof OS_LABEL];
}

/** 줄의 표시. 고정한 버전은 자꾸 실패해도 계속 쓴다 */
export function noteMarks(note: NoteState): { text: string; strong: boolean }[] {
  const marks: { text: string; strong: boolean }[] = [];
  if (note.disabled) marks.push({ text: '끔', strong: false });
  else if (note.shaky)
    marks.push({ text: note.live ? '자꾸 실패' : '실패가 쌓여 쉬는 중', strong: true });
  if (note.pinned) marks.push({ text: `v${note.revision} 고정`, strong: false });
  if (note.newer > 0) marks.push({ text: `새 버전 ${note.newer}`, strong: false });
  return marks;
}

/** 해낸 일의 평균: "화면 4.2번 · 38초 (3건 평균)" */
export function noteEffect(effect: AppNote['withNote']): string {
  if (!effect) return '아직 없음';
  const turns = Math.round(effect.turns * 10) / 10;
  return `화면 ${turns}번 · ${Math.round(effect.ms / 1000)}초 (${effect.runs}건 평균)`;
}

/** "12번 중 9번 성공 · 평균 6차례 · 31초" */
export function outcomeText(o: AppOutcome): string {
  const mean =
    o.turns === null || o.ms === null
      ? ''
      : ` · 평균 ${Math.round(o.turns)}차례 · ${Math.round(o.ms / 1000)}초`;
  return `${o.runs}번 중 ${o.done}번 성공${mean}`;
}

/** 이름이 있는 단추가 이보다 적으면 순서를 배우기 어려운 앱 */
const NAMED_LOW = 0.5;

/** "배운 순서로 5번 · 평균 12초 (순서 없이 41초)" (D1c-2) */
export function outcomeRoutine(o: AppOutcome): string {
  if (!o.routine)
    return o.named !== null && o.named < NAMED_LOW
      ? '단추에 이름이 없는 화면이 많아 순서를 배우기 어려워요'
      : '';
  const sec = (ms: number) => `${Math.round(ms / 1000)}초`;
  const { runs, ms, plainMs } = o.routine;
  const plain = plainMs === null ? '' : ` (순서 없이 ${sec(plainMs)})`;
  return `배운 순서로 ${runs}번${ms === null ? '' : ` · 평균 ${sec(ms)}${plain}`}`;
}

/** "눌러도 화면이 그대로 2 · 시간이 다 됨 1" */
export function outcomeWhy(o: AppOutcome): string {
  return o.why.map((w) => `${DID_WHY[w.code]} ${w.count}`).join(' · ');
}

/** 입력 칸의 글 → 줄. 빈 줄은 뺀다 */
export function noteLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}
