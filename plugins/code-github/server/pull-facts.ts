import type { ForgeSource } from './forge.gateway';
import { ForgeOpinionGateway } from './forge-opinion.gateway';
import type { PullFacts } from './plan.policy';

/** 머지해도 되는지 볼 것을 GitHub에서 읽는다 (트랜잭션 밖에서). 토큰이 없으면 null */
export async function pullFacts(
  forges: ForgeSource,
  pull: { spaceId: string; url: string; number: number },
): Promise<PullFacts | null> {
  const [rest, graph] = await Promise.all([
    forges.of(pull.spaceId),
    ForgeOpinionGateway.of(forges, pull.spaceId),
  ]);
  if (!rest || !graph) return null;
  const now = await graph.standing(pull.url, pull.number);
  const checks = now.open ? (await rest.status(pull.url, now.headSha)).checks : 'none';
  return { ...now, checks };
}
