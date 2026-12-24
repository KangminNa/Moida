import type { ReplyWatch } from './types';

// 답장 지켜보기의 말 (V5b). 까닭의 이름은 앱(apps/hub/src/watch/watch-plan.ts)이 정한다

const STATE: Record<ReplyWatch['state'], string> = {
  watching: '지켜보는 중',
  heard: '새 말에 답을 준비하는 중',
  drafted: '그 컴퓨터의 Moida 앱에서 보내기를 기다려요',
  sending: '보내는 중',
  paused: '잠시 멈춤',
  stopped: '끝났어요',
};
const PAUSED: Record<string, string> = {
  paused: '컴퓨터가 멈춰 있어요',
  minimized: '메신저 창이 최소화돼 있어요',
  other_site: '브라우저가 다른 탭을 보고 있어요',
  other_chat: '다른 대화가 열려 있어요',
  scrolled: '대화가 맨 아래로 내려와 있지 않아요',
  unreadable: '대화를 읽지 못했어요',
};
const ENDED: Record<string, string> = {
  person: '사람이 멈췄어요',
  moda: 'Moda가 끝냈어요',
  halted: '컴퓨터를 멈춰서 끝났어요',
  app_closed: 'Moida 앱이 꺼져서 끝났어요',
  time: '정한 시간이 지났어요',
  max: '정한 답장 수를 다 보냈어요',
  reads: '너무 자주 바뀌는 대화라 끝냈어요',
  window_gone: '메신저 창이 닫혔어요',
  no_grant: '앱을 다룰 권한이 없어졌어요',
  group: '단체 대화방이라 끝냈어요',
  unseen: '답장이 나갔는지 확인하지 못해 끝냈어요. 메신저에서 확인해 주세요',
  gone: '이 세션이 옮겨지거나 지워졌어요',
};

/** 지금 모습 한 줄 */
export function watchLine(w: Pick<ReplyWatch, 'state' | 'reason'>): string {
  const reason = w.reason ?? '';
  if (w.state === 'paused') return `${STATE.paused} · ${PAUSED[reason] ?? '화면을 볼 수 없어요'}`;
  if (w.state === 'stopped') return ENDED[reason] ?? STATE.stopped;
  return STATE[w.state];
}
