import { BaseJob, ExternalFailure, type OwnCall } from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { pullFacts } from './pull-facts';

type Due = { id: string; spaceId: string; number: number; url: string };

// 30초마다: 머지를 예약한 PR을 GitHub에서 읽어 기다릴지 · 취소할지 · 머지로 넘길지 정한다 (O6c, docs/허브.md 5y).
// 머지는 MergeJob이 한다. GitHub에 닿지 못하면 다음 차례에 다시 본다
export class PlanJob extends BaseJob {
  readonly name = 'merge-plan';

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  async run(own: OwnCall): Promise<void> {
    const { pulls } = JSON.parse(JSON.stringify(await own('claimPlans', {}))) as { pulls: Due[] };
    for (const pull of pulls)
      try {
        const facts = await pullFacts(this.forges, pull);
        if (facts) await own('stepPlan', { pullId: pull.id, ...facts });
        else await own('blindPlan', { pullId: pull.id });
      } catch (error) {
        if (error instanceof ForgeRefused) await own('blindPlan', { pullId: pull.id });
        else if (!(error instanceof ExternalFailure)) throw error;
      }
  }
}
