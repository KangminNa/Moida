import { BaseJob, ExternalFailure, type OwnCall } from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';

type Creating = {
  id: string;
  spaceId: string;
  name: string;
  description: string;
  private: boolean;
};

// 30초마다: 승인된 저장소 만들기 요청을 잡고(claimCreates) → GitHub에 만들고(트랜잭션 밖, POST /user/repos) →
// 등록 · 잇기 · 결과를 적는다(reportCreate). 토큰이 없거나 GitHub가 거절하면(권한 없음 등) 까닭과 함께 실패로 적는다.
// 닿지 못하면(네트워크) 적지 않고 다음 차례에 다시 잡는다 (잡은 지 5분 뒤). 같은 이름이 이미 있으면 그 저장소를 잇는다
export class RepoCreateJob extends BaseJob {
  readonly name = 'repo-create';
  static readonly NO_TOKEN = 'GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요';

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  async run(own: OwnCall): Promise<void> {
    const { asks } = JSON.parse(JSON.stringify(await own('claimCreates', {}))) as {
      asks: Creating[];
    };
    for (const ask of asks) {
      const fail = (error: string) => own('reportCreate', { askId: ask.id, error });
      const forge = await this.forges.of(ask.spaceId);
      if (!forge) {
        await fail(RepoCreateJob.NO_TOKEN);
        continue;
      }
      try {
        const made = await forge.createRepo(ask.name, ask.description, ask.private);
        await own('reportCreate', {
          askId: ask.id,
          fullName: made.fullName,
          url: made.url,
          base: made.defaultBranch,
        });
      } catch (error) {
        if (error instanceof ForgeRefused) await fail(error.message);
        else if (!(error instanceof ExternalFailure)) throw error;
      }
    }
  }
}
