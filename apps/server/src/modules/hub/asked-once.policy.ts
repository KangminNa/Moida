import { createHash } from 'node:crypto';

/**
 * Moda가 다시 보낸 같은 부탁인가를 가르는 값 (2026-12-31). request_id는 AI가 짓는 이름이라 "step-1"처럼 다른 대화에서 또 나온다.
 * 이름만 보면 예전에 끝난 스크립트가 돌아와 아무것도 하지 않고 한 줄 안다. 맡긴 일과 내용까지 같을 때만 같은 부탁이다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 판단 한 곳
export class AskedOnce {
  static key(taskId: string | null, requestId: string, what: unknown): string {
    const parts = JSON.stringify([taskId, requestId, what]);
    return `asked:${createHash('sha256').update(parts).digest('hex')}`;
  }
}
