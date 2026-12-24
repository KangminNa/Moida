import { BaseJob, ExternalFailure, type OwnCall } from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { ForgeOpinionGateway, type OpinionReply } from './forge-opinion.gateway';

type Due = {
  id: string;
  spaceId: string;
  number: number;
  headSha: string;
  url: string;
  read: boolean;
  reply: boolean;
};

// 30초마다: 리뷰 이어 고치기를 켠 PR의 의견을 읽어 맡기고, 사람이 누른 답글을 올린다 (O6b, docs/허브.md 5x).
// GitHub는 여기서 트랜잭션 밖에 부르고, 닿지 못하면 다음 차례에 다시 한다
export class ReviewJob extends BaseJob {
  readonly name = 'review';

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  async run(own: OwnCall): Promise<void> {
    const { pulls } = (await call(own, 'claimReviews', {})) as { pulls: Due[] };
    for (const pull of pulls) {
      const forge = await ForgeOpinionGateway.of(this.forges, pull.spaceId);
      if (!forge) continue;
      try {
        if (pull.reply) await this.reply(own, forge, pull);
        if (pull.read) await this.read(own, forge, pull);
      } catch (error) {
        if (!(error instanceof ExternalFailure)) throw error;
      }
    }
  }

  private async read(own: OwnCall, forge: ForgeOpinionGateway, pull: Due): Promise<void> {
    const pullId = pull.id;
    try {
      const found = await forge.opinions(pull.url, pull.number);
      await own('takeOpinions', { pullId, seen: pull.headSha, ...found });
      await own('startReview', { pullId });
    } catch (error) {
      if (!(error instanceof ForgeRefused)) throw error;
      await own('blindReview', { pullId });
    }
  }

  private async reply(own: OwnCall, forge: ForgeOpinionGateway, pull: Due): Promise<void> {
    const { replies } = (await call(own, 'claimReplies', { pullId: pull.id })) as {
      replies: (OpinionReply & { id: string })[];
    };
    for (const { id, ...reply } of replies)
      try {
        const postedId = await forge.reply(pull.url, pull.number, reply);
        await own('keepReply', { id, postedId, error: null });
      } catch (error) {
        if (!(error instanceof ForgeRefused)) throw error;
        await own('keepReply', { id, postedId: null, error: error.message.slice(0, 300) });
      }
  }
}

/** 동작의 답(View)을 글자로 바꿔 읽는다 */
const call = async (own: OwnCall, name: string, input: object): Promise<unknown> =>
  JSON.parse(JSON.stringify(await own(name, input)));
