import { BaseJob, ExternalFailure, type OwnCall } from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { MERGE_WAIT_MS, type MergeOutcome } from './merges';
import { PlanPolicy } from './plan.policy';
import { pullFacts } from './pull-facts';

type Waiting = {
  id: string;
  number: number;
  headSha: string;
  /** 그 커밋이 올라온 때 */
  headAt: string;
  askedAt: string;
  url: string;
  /** 저장소의 기준 브랜치 */
  base: string;
  spaceId: string;
  /** 사람이 예약한 머지 (O6c). 승인으로 온 것이면 false */
  planned: boolean;
};

// 30초마다: 승인된 PR을 잡고(claimMerges) → CI 상태를 보고 머지(트랜잭션 밖) → 결과를 적는다(reportMerge).
// CI가 도는 중이거나 저장소 서비스에 닿지 못하면 다음 차례에 다시 보고, 승인 뒤 MERGE_WAIT_MS가 지나면 떨어진 것으로 적는다.
// 방금 올라온 커밋은 검사가 다 뜰 때까지 기다린다 (PlanPolicy.early). 그 뒤에도 상태가 0개면 CI가 없는 저장소라 머지한다:
// 칸 러너가 돌린 검사가 PR 본문 · 결재에 있다
export class MergeJob extends BaseJob {
  readonly name = 'merge';
  static readonly NO_TOKEN = 'GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요';

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  async run(own: OwnCall): Promise<void> {
    // own은 동작의 View를 그대로 돌려준다: 응답 모양(toJSON)으로 읽는다
    const { pulls } = JSON.parse(JSON.stringify(await own('claimMerges', {}))) as {
      pulls: Waiting[];
    };
    for (const pull of pulls) {
      const late = Date.now() - new Date(pull.askedAt).getTime() > MERGE_WAIT_MS;
      const report = (outcome: MergeOutcome, error: string | null = null) =>
        own('reportMerge', { pullId: pull.id, outcome, error });
      const forge = await this.forges.of(pull.spaceId);
      if (!forge) {
        // 토큰을 넣을 때까지 기다리다 늦으면 떨어진 것으로
        await report(late ? 'failed' : 'wait', late ? MergeJob.NO_TOKEN : null);
        continue;
      }
      try {
        if (pull.planned && !(await this.still(pull))) {
          await report('back');
          continue;
        }
        const { checks } = await forge.status(pull.url, pull.headSha);
        if (checks === 'failure') {
          await report('failed', 'CI가 통과하지 않았어요. 고친 뒤 다시 승인해 주세요');
          continue;
        }
        if (checks === 'pending' || PlanPolicy.early(new Date(pull.headAt))) {
          await report(late ? 'failed' : 'wait', late ? 'CI가 30분 안에 끝나지 않았어요' : null);
          continue;
        }
        await forge.merge(pull.url, pull.number, pull.headSha, pull.base);
        await report('merged');
      } catch (error) {
        if (error instanceof ForgeRefused) await report('failed', error.message);
        else if (error instanceof ExternalFailure)
          await report(late ? 'failed' : 'wait', late ? error.message : null);
        else throw error;
      }
    }
  }

  /** 예약한 PR은 머지하기 바로 전에 의견과 커밋을 다시 읽는다 */
  private async still(pull: Waiting): Promise<boolean> {
    const facts = await pullFacts(this.forges, pull);
    return !facts || PlanPolicy.still(facts, pull.headSha, pull.base);
  }
}
