import type { SiteFlow } from './types';

// 새것을 확인하는 앱의 모습 (docs/허브.md 8p장). 까닭의 이름은 앱(apps/hub/src/flow/site-flow.ts)이 정하고, 앱의 권한 탭도 같은 말을 쓴다

const WHY: Record<string, string> = {
  login: '로그인이 풀려서 쉬고 있어요. 그 컴퓨터의 Chrome에서 로그인해 주세요',
  tab: '탭이 닫혀서 쉬고 있어요. 열면 이어서 확인해요',
  chrome: 'Chrome에 연결되지 않아 쉬고 있어요',
  slow: '사이트가 답하지 않아 다시 해 보고 있어요',
  no_grant: '그 컴퓨터를 다룰 권한이 없어 쉬고 있어요',
  paused: '그 컴퓨터가 멈춰 있어 쉬고 있어요',
  changed: '사이트가 바뀌어 멈췄어요. 대화에서 다시 배우라고 해 주세요',
  api_gone: '배운 읽기 방법이 없어져 멈췄어요. 대화에서 다시 배우라고 해 주세요',
};

/** 어느 컴퓨터가 어디를 확인하는지, 쉬거나 멈췄으면 그 까닭 */
export function flowLine(f: Pick<SiteFlow, 'hubName' | 'site' | 'state' | 'reason'>): string {
  const where = `${f.hubName} · ${f.site}`;
  if (f.reason !== null) return `${where} · ${WHY[f.reason] ?? '확인을 쉬고 있어요'}`;
  return f.state === 'stopped' ? `${where} · 멈췄어요` : where;
}
