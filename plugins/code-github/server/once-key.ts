import { createHash } from 'node:crypto';
import type { Actor } from '../../../apps/server/src/plugin-api';

/**
 * 같은 요청인가를 가르는 값 (2026-12-31, docs/코드작업.md 9f). request_id는 AI가 짓는 이름이라 "fix-1"처럼 다른 대화 · 다른 회차에서 또 나온다.
 * Moda는 하나뿐이라 에이전트로 세면 몇 주 전에 끝난 요청이 돌아온다. 그래서 부른 작업과 내용까지 같을 때만 같은 요청이다
 */
export function onceKey(actor: Actor, requestId: string, what: readonly unknown[]): string {
  const parts = JSON.stringify([actor.runTask(), requestId, ...what]);
  return createHash('sha256').update(parts).digest('hex');
}
