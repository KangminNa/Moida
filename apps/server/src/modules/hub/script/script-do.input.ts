import { BaseRequest } from '../../platform';
import { HubRunInput } from './script.input';

/**
 * hub_do { hub_id?, request_id, goal, app?, url?, tab?, until?, steps?, feature?, aim?, seconds?, monitor?, wait_seconds? } (V1 2026-12-22, docs/허브.md 5m장):
 * 목표 하나를 desktop.do 한 단계짜리 스크립트로. 그 컴퓨터의 앱이 화면을 보며 끝까지 한다. 앱의 pc_do와 같은 모양
 */
export class HubDoInput extends BaseRequest {
  static readonly GOAL_MAX = 2000;
  /** 그 컴퓨터의 확인 창에 보일 목적 한 줄 (G1) */
  static readonly AIM_MAX = 120;
  /** 나눠 할 단계 (D1b) */
  static readonly STEPS_MAX = 8;
  static readonly SECONDS_MAX = 600;
  /** 화면을 보며 일하는 시간 (초). 사람의 확인을 기다린 시간은 앱이 빼고 센다 */
  private static readonly SECONDS = 180;
  /** 스크립트 전체에 더 두는 시간: 확인 창을 몇 번 기다릴 몫 */
  private static readonly CONFIRM_ROOM = 300;

  private constructor(readonly run: HubRunInput) {
    super();
  }

  static fromTool(raw: unknown): HubDoInput {
    return BaseRequest.read(raw, (f) => {
      const hubId = f.optionalText('hub_id', 36) === null ? null : f.uuid('hub_id');
      const goal = f.text('goal', HubDoInput.GOAL_MAX);
      const seconds =
        f.optionalInteger('seconds', 10, HubDoInput.SECONDS_MAX) ?? HubDoInput.SECONDS;
      const app = f.optionalText('app', 100);
      const url = f.optionalText('url', 500);
      const tab = f.optionalText('tab', 200);
      const until = f.optionalText('until', 500);
      const feature = f.optionalText('feature', 40);
      const aim = f.optionalText('aim', HubDoInput.AIM_MAX);
      const steps = f.optionalNestedList('steps', HubDoInput.STEPS_MAX).map((s) => {
        const what = s.text('do', 500);
        const end = s.optionalText('until', 300);
        return end === null ? { do: what } : { do: what, until: end };
      });
      if (steps.length === 1) f.reject('steps', '2개부터예요. 하나면 goal에 적어요');
      const monitor = f.optionalInteger('monitor', 1, 8);
      const args = {
        goal,
        seconds,
        ...(app === null ? {} : { app }),
        ...(url === null ? {} : { url }),
        ...(tab === null ? {} : { tab }),
        ...(until === null ? {} : { until }),
        ...(steps.length === 0 ? {} : { steps }),
        ...(feature === null ? {} : { feature }),
        ...(aim === null ? {} : { aim }),
        ...(monitor === null ? {} : { monitor }),
      };
      return new HubDoInput(
        HubRunInput.fromTool({
          ...(hubId ? { hub_id: hubId } : {}),
          request_id: f.requestId('request_id'),
          script: {
            goal: goal.slice(0, 200),
            scope: { hands: ['desktop'], apps: app === null ? [] : [app] },
            steps: [{ kind: 'exact', hand: 'desktop', verb: 'do', args }],
            limits: { seconds: seconds + HubDoInput.CONFIRM_ROOM, retries: 0, l2_turns: 0 },
            background: 'off',
          },
          wait_seconds: f.optionalInteger('wait_seconds', 0, 120) ?? 120,
        }),
      );
    });
  }
}
