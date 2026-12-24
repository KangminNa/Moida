import type { LocalScripts } from '../local/local-scripts';
import type { ScriptSpec } from '../script';
import { samePerson } from './chat-lines';
import type { SendResult, WatchPlan } from './watch-plan';

// 사람이 누른 답을 그 대화에 보낸다 (V5b). 화면을 보며 하는 일(desktop.do) 그대로다.
// 사람이 이미 글과 상대를 보고 눌렀으므로 바로 그 글 · 그 상대일 때만 한 번 더 묻지 않는다. 다르면 여느 때처럼 묻는다

const SECONDS = 180;
/** 서버의 기록에 답 글 대신 남는 말 */
const HIDDEN = '[사람이 앱에서 누른 답장]';

export class WatchSend {
  constructor(private readonly scripts: Pick<LocalScripts, 'run' | 'wait'>) {}

  async send(taskId: string, plan: WatchPlan, text: string): Promise<SendResult> {
    let pressed = false;
    const id = this.scripts.run(taskId, WatchSend.script(plan, text), false, null, {
      logged: WatchSend.script(plan, HIDDEN),
      watchId: plan.id,
      sends: (to, typed) => {
        if (pressed || typed.trim() !== text.trim() || !samePerson(to, plan.partner)) return false;
        pressed = true;
        return true;
      },
    });
    // 스크립트의 시간 한도가 이 기다림을 끝낸다
    const end = await this.scripts.wait(taskId, id, (SECONDS + 330) * 1000);
    const outputs = (end.result as { outputs?: unknown } | null)?.outputs;
    const out = (Array.isArray(outputs) ? outputs.at(-1) : null) as {
      sent?: { state?: unknown };
      stuck?: unknown;
    } | null;
    if (out?.sent) return { state: out.sent.state === 'seen' ? 'seen' : 'unseen' };
    // 보내기까지 갔는데 결과가 없으면 나갔는지 모른다: 다시 보내게 두지 않는다
    if (pressed) return { state: 'unseen' };
    const why = typeof out?.stuck === 'string' ? out.stuck : end.summary;
    return { state: 'failed', why: (why ?? '보내지 못했어요').slice(0, 200) };
  }

  private static script(plan: WatchPlan, text: string): ScriptSpec {
    const goal = `${plan.app}에 열린 ${plan.partner}와의 대화에 아래 글을 한 글자도 바꾸지 말고 그대로 한 번 보낸다. 다른 대화에는 보내지 않는다.\n\n${text}`;
    const args = { goal, app: plan.app, seconds: SECONDS };
    return {
      goal: `${plan.partner}에게 답장 보내기`,
      scope: { hands: ['desktop'], apps: [plan.app], sites: [], folders: [] },
      steps: [{ kind: 'exact', hand: 'desktop', verb: 'do', args }],
      limits: { seconds: SECONDS + 300, retries: 0, l2_turns: 0 },
      background: 'off',
    } as ScriptSpec;
  }
}
