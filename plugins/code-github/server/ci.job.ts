import { BaseJob, ExternalFailure, type OwnCall } from '../../../apps/server/src/plugin-api';
import { type ForgeGateway, ForgeRefused } from './forge.gateway';

type Open = { id: string; headSha: string; url: string };

// 30초마다: 열린 PR의 head 커밋 상태를 읽어(claimChecks → Forgejo, 트랜잭션 밖) CI · 미리 보기를 적는다(reportChecks).
// 승인 카드는 이 값을 보여 준다 (docs/운영.md 8.2 "승인 카드(PR · CI · 미리 보기)"). 닿지 못하면 다음 차례에 다시
export class CiJob extends BaseJob {
  readonly name = 'ci';

  constructor(private readonly forge: ForgeGateway | null) {
    super();
  }

  async run(own: OwnCall): Promise<void> {
    const forge = this.forge;
    if (!forge) return;
    const { pulls } = JSON.parse(JSON.stringify(await own('claimChecks', {}))) as {
      pulls: Open[];
    };
    for (const pull of pulls) {
      try {
        const status = await forge.status(pull.url, pull.headSha);
        await own('reportChecks', {
          pullId: pull.id,
          headSha: pull.headSha,
          ci: status.checks,
          preview: status.preview,
        });
      } catch (error) {
        // 저장소 서비스가 거절(권한 · 없는 커밋)하거나 닿지 못하면 카드는 "아직 모름" 그대로 두고 다음 차례에
        if (!(error instanceof ForgeRefused || error instanceof ExternalFailure)) throw error;
      }
    }
  }
}
