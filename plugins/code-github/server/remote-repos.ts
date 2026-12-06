import {
  type Actor,
  Operation,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource } from './forge.gateway';
import { repos } from './schema';
import { RemoteRepoListView, RemoteRepoView } from './views';

/**
 * GET /api/p/code-github/remote-repos: 토큰으로 볼 수 있는 GitHub 저장소 (주인, K3a 2026-12-06).
 * 새 프로젝트에서 목록으로 고른다. 등록한 저장소(주소가 같은 것)면 그 id를 함께 준다: 다시 등록하지 않게.
 * 읽기 동작이라 트랜잭션 밖이다 (GitHub를 부르는 동안 연결을 잡지 않는다)
 */
export class RemoteRepos extends Read<null> {
  readonly name = 'remoteRepos';
  readonly allow = Operation.OWNER;

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  input(): null {
    return null;
  }

  async run(work: Work, actor: Actor): Promise<RemoteRepoListView> {
    const spaceId = actor.requireSpace();
    const forge = await this.forges.of(spaceId);
    if (!forge)
      throw new RuleViolation('GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요');
    // GitHub가 거절하면(토큰이 틀림 · 권한 없음) 까닭과 함께 422
    const remote = await forge.listRepos().catch((error: unknown) => {
      if (error instanceof ForgeRefused)
        throw new RuleViolation(error.message).because('forge_refused');
      throw error;
    });
    const known = await work.rows(repos, { space_id: spaceId, archived_at: null });
    const idOf = new Map(known.map((r) => [RemoteRepos.key(r.url), r.id]));
    return new RemoteRepoListView(
      remote.map(
        (r) =>
          new RemoteRepoView(
            r.fullName,
            r.url,
            r.defaultBranch,
            r.isPrivate,
            r.pushedAt,
            idOf.get(RemoteRepos.key(r.url)) ?? null,
          ),
      ),
    );
  }

  /** 같은 저장소인지 볼 열쇠: 끝의 .git · / 와 대소문자를 뺀다 */
  private static key(url: string): string {
    return url
      .trim()
      .replace(/\/+$/, '')
      .replace(/\.git$/, '')
      .toLowerCase();
  }
}
