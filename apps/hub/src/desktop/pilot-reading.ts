import type { PilotAnswer } from './pilot-answer';

// 화면을 보며 읽은 것 (V4 2026-12-24, docs/허브.md 5z장). 모델이 읽은 글과 대화 상대를 끝 결과에 글로 싣는다:
// 그림만 돌려주면 Moda가 그 대화로 지난 세션을 찾을 수 없다. 서버의 기록에는 상대의 이름만 남고 글은 가지 않는다 (hub-runs.ts)

export class PilotReading {
  private who = '';
  private text = '';

  /** 모델이 차례마다 낸 read. 더 읽었으면 마지막 것이 앞의 것까지 담는다 (prompts-hub-pilot.md) */
  add(plan: PilotAnswer | null): void {
    if (!plan?.read) return;
    this.who = plan.read.with || this.who;
    this.text = plan.read.text || this.text;
  }

  /** 보내기를 했다: 읽은 것이 없어도 상대는 남긴다 */
  sent(to: string): void {
    this.who = to || this.who;
  }

  view(): { with?: string; read?: string } {
    return {
      ...(this.who ? { with: this.who } : {}),
      ...(this.text ? { read: this.text } : {}),
    };
  }
}
