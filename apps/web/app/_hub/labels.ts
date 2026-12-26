import { ago } from '../_lib/time-ago';
import type { Hub, HubGrant, HubScript, HubStep } from './types';

// 허브 값 → 화면 문구 (H1)

/** 손 */
export const HAND_LABEL: Record<HubGrant['hand'], string> = {
  browser: '브라우저 (옛 손)',
  files: '파일',
  shell: '셸',
  desktop: '데스크톱',
};

/** 손마다 대상 칸의 예시 (빈칸이면 그 손 전체) */
export const TARGET_HINT: Record<HubGrant['hand'], string> = {
  browser: '호스트 (예: github.com, 하위 도메인 포함)',
  files: '절대 경로 (예: /Users/me/work)',
  shell: '명령을 돌릴 폴더의 절대 경로',
  desktop: '앱 이름 (예: chrome, notepad, excel. .exe · .app 빼고)',
};

export const MODE_LABEL: Record<HubGrant['mode'], string> = { read: '보기', write: '조작' };

export const SCRIPT_STATUS_LABEL: Record<HubScript['status'], string> = {
  sent: '보냄',
  running: '하는 중',
  escalated: 'Moda에게 묻는 중',
  done: '끝남',
  failed: '실패',
  stopped: '멈춤',
};

/** 단계 줄의 표시 */
export const STEP_MARK: Record<HubStep['state'], string> = { run: '●', done: '✓', fail: '✕' };

/** 목록 한 줄의 상태 (H1d): 끊김 · 멈춤 · 묻는 중 · 일하는 중 · 쉬는 중 */
export function hubLine(hub: Hub): string {
  if (!hub.online) return hub.lastSeenAt ? `끊김 · ${ago(hub.lastSeenAt)}` : '끊김';
  if (hub.paused) return '멈춤';
  if (hub.now?.status === 'escalated') return `Moda에게 묻는 중 · ${hub.now.goal}`;
  if (hub.now) return `일하는 중 · ${hub.now.goal}`;
  if (hub.busy) return '일하는 중';
  return hub.lastSeenAt ? `쉬는 중 · ${ago(hub.lastSeenAt)}` : '쉬는 중';
}

/** 권한 한 줄: "브라우저 · github.com" */
export function grantLabel(g: Pick<HubGrant, 'hand' | 'target'>): string {
  return `${HAND_LABEL[g.hand]} · ${g.target || '전체'}`;
}

/**
 * 지금 기다리는 것 (H3c): 앞 스크립트가 끝나기를 · 그 컴퓨터 앞의 사람이 확인하기를. 없으면 null.
 * 확인은 그 컴퓨터에서만 하므로 웹에는 푸는 단추가 없다
 */
export function waitingLabel(waiting: HubScript['waiting']): string | null {
  if (!waiting || typeof waiting !== 'object') return null;
  const w = waiting as { for?: unknown; ahead?: unknown };
  if (w.for === 'queue')
    return typeof w.ahead === 'number' && w.ahead > 0
      ? `줄 서 있어요 (앞에 ${w.ahead}개)`
      : '줄 서 있어요';
  if (w.for === 'confirm') return '그 컴퓨터에서 확인 기다려요';
  return null;
}
