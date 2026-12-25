import { Logger } from '@nestjs/common';

/** 연결을 연 사람이 지금도 그 사람인가 (로그아웃 · 내보냄 · 끊은 기기면 false) */
export type StillAllowed = () => Promise<boolean>;

/** 열어 둔 연결의 요청자를 다시 확인하는 간격. 테스트는 짧게 (MOIDA_SOCKET_PING_MS) */
export function recheckMs(): number {
  return Number(process.env.MOIDA_SOCKET_PING_MS) || 20_000;
}

// 열어 두는 연결(흘려보내기 · 같이 쓰기)은 열 때 한 번만 요청자를 정한다. 그 뒤에 로그인이 끝나도 계속 받지 않게
// 간격마다 다시 본다 (2026-12-25). 확인하지 못했으면(DB 오류) 끊지 않고 다음에 다시 본다.
/** 다시 보기를 시작한다. 권한이 끝났으면 ended를 한 번 부른다. 돌려준 것을 부르면 그만 본다 */
export function watchAccess(still: StillAllowed, ended: () => void): () => void {
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearInterval(timer);
  };
  const timer = setInterval(() => {
    still().then(
      (ok) => {
        if (ok || stopped) return;
        stop();
        ended();
      },
      (error: unknown) => new Logger('연결 다시 확인').warn(`확인하지 못했어요: ${String(error)}`),
    );
  }, recheckMs());
  return stop;
}
