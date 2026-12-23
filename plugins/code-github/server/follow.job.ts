import { BaseJob, ExternalFailure, type OwnCall } from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { ForgeCheckGateway } from './forge-check.gateway';

type Due = {
  id: string;
  spaceId: string;
  number: number;
  headSha: string;
  url: string;
  base: string;
  next: 'step' | 'read' | 'pass';
};

// 30초마다: 이어 고치기를 켠 PR을 한 걸음씩 (O6a, docs/허브.md 5w). GitHub는 여기서 트랜잭션 밖에 부르고,
// 닿지 못하거나 거절하면 다음 차례에 다시 본다
export class FollowJob extends BaseJob {
  readonly name = 'follow';

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  async run(own: OwnCall): Promise<void> {
    const { pulls } = JSON.parse(JSON.stringify(await own('claimFollows', {}))) as { pulls: Due[] };
    for (const pull of pulls) {
      const pullId = pull.id;
      if (pull.next === 'step') await own('stepFollow', { pullId });
      else if (pull.next === 'pass') await own('passFollow', { pullId });
      else await this.read(own, pull);
    }
  }

  private async read(own: OwnCall, pull: Due): Promise<void> {
    const forge = await ForgeCheckGateway.of(this.forges, pull.spaceId);
    if (!forge) return;
    try {
      const found = await forge.failure(pull.url, pull.number, pull.headSha, pull.base);
      await own('takeFailure', { pullId: pull.id, seen: pull.headSha, ...found });
    } catch (error) {
      if (!(error instanceof ForgeRefused || error instanceof ExternalFailure)) throw error;
    }
  }
}
