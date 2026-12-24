import { type Rec, rec, str } from './rec';

// 화면을 보며 한 일(pc_do · hub_do)의 도구 줄 (V4, docs/세션.md 10장). 결과는 큰 JSON이고 읽은 대화 글이 들어 있다.
// 정리본은 팀 사람 모두가 보므로 읽은 글은 빼고 "[앱 kakaotalk · 상대 김민준] 끝남"만 남긴다. 원본 파일은 그대로다.
// 그 표시에서 대상(app `kakaotalk/김민준`, site)을 뽑아 "그 사람과 한 일"을 다시 찾을 수 있다

const TOOL = /(^|[^a-z])(pc|hub)_(do|look|act|run|status|reply)$/;
/** 답장 지켜보기의 도구 (V5b): 결과에 상대의 말이 든다. 앱 · 상대와 무엇을 했는지만 남긴다 */
const WATCH = /(^|[^a-z])pc_(watch|watch_read|answer|watch_stop)$/;
const DO = /(^|[^a-z])(pc|hub)_do$/;
const MARK = /\[앱 ([^\]·]+)(?: · 사이트 ([^\]·]+))?(?: · 상대 ([^\]·]+))?\]/g;
/** 읽은 글이 든 결과인데 JSON으로 읽지 못했을 때 (잘린 결과) */
const HAS_READ = /"read"\s*:\s*"/;

export interface DeskPlace {
  app: string;
  site: string | null;
  person: string | null;
}

export const DeskLine = {
  /** 목표 하나를 맡기는 도구: 대상은 목표 글이 아니라 결과의 표시에서만 뽑는다 */
  isDo: (tool: string): boolean => DO.test(tool),

  /** 결과 글을 바꿔 쓸 것. 화면을 보며 한 일이 아니면 null (그대로 쓴다) */
  shape(tool: string, result: string): string | null {
    if (WATCH.test(tool)) return watched(result);
    if (!TOOL.test(tool)) return null;
    let body: Rec | null = null;
    try {
      body = rec(JSON.parse(result));
    } catch {
      return HAS_READ.test(result) ? '' : null;
    }
    const outputs = rec(body?.result)?.outputs;
    const runs = (Array.isArray(outputs) ? outputs : [])
      .map(rec)
      .filter((o): o is Rec => typeof o?.done === 'boolean' && typeof o.turns === 'number');
    if (runs.length === 0) return null;
    return runs.map(line).join(' ');
  },

  /** 줄의 `→` 뒤 표시에서 앱 · 사이트 · 상대 */
  places(tool: string, text: string): DeskPlace[] {
    if (!TOOL.test(tool) && !WATCH.test(tool)) return [];
    const arrow = text.indexOf(' → [앱 ');
    if (arrow < 0) return [];
    return [...text.slice(arrow).matchAll(MARK)].map((m) => ({
      app: (m[1] ?? '').trim().toLowerCase(),
      site: m[2]?.trim().toLowerCase() ?? null,
      person: m[3]?.trim().toLowerCase() ?? null,
    }));
  },
};

function watched(result: string): string {
  let body: Rec | null = null;
  try {
    body = rec(JSON.parse(result));
  } catch {
    // 읽지 못한 결과에는 대화가 들어 있을 수 있다
    return '';
  }
  const [app, person] = [word(body?.app), word(body?.with)];
  const mark = app && person ? `[앱 ${app} · 상대 ${person}] ` : '';
  return `${mark}${word(body?.code) || word(body?.state)}`.trim();
}

function line(run: Rec): string {
  const site = word(run.site);
  const person = word(run.with);
  const stuck = word(run.stuck, 120);
  const mark = [
    `앱 ${word(run.app) || '모름'}`,
    ...(site ? [`사이트 ${site}`] : []),
    ...(person ? [`상대 ${person}`] : []),
  ].join(' · ');
  return `[${mark}] ${run.done ? '끝남' : `못 끝냄${stuck ? `: ${stuck}` : ''}`}`;
}

/** 표시를 깨는 글자를 뺀 한 줄 */
function word(value: unknown, max = 60): string {
  return (str(value) ?? '')
    .replace(/[[\]·→\s]+/g, ' ')
    .trim()
    .slice(0, max);
}
