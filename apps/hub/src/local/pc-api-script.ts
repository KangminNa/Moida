import type { ScriptSpec, StepSpec } from '../script';

// pc_api_learn · pc_api_call을 스크립트 하나로 (docs/허브.md 8o장): 권한 · 멈춤 · 기록을 다른 pc_*와 똑같이 지난다

type Args = Readonly<Record<string, unknown>>;

export const API_TOOLS: ReadonlySet<string> = new Set(['pc_api_learn', 'pc_api_call']);

export function apiScript(name: string, a: Args): ScriptSpec {
  const site = typeof a.site === 'string' ? a.site.slice(0, 253) : '';
  const learn = name === 'pc_api_learn';
  const keys = learn ? ['step', 'picks'] : ['api', 'args'];
  const args: Record<string, unknown> = { site };
  for (const key of keys) if (a[key] !== undefined) args[key] = a[key];
  const what = learn ? '읽기 API 배우기' : `${String(a.api ?? 'API 목록').slice(0, 40)} 읽기`;
  const step: StepSpec = {
    kind: 'exact',
    hand: 'desktop',
    verb: learn ? 'site.learn' : 'site.call',
    args,
  };
  return {
    goal: `${site.slice(0, 100)} ${what}`,
    scope: { hands: ['desktop'], sites: [], apps: [], folders: [] },
    steps: [step],
    limits: { seconds: learn ? 300 : 100, retries: 0, l2_turns: 0 },
  };
}
