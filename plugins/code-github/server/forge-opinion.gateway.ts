import { ExternalFailure } from '../../../apps/server/src/plugin-api';
import { ForgeGateway, ForgeRefused, type ForgeSource, type Json } from './forge.gateway';
import type { PullFacts } from './plan.policy';
import type { ReviewItemKind } from './tables';

/** 의견에 달린 말 하나 */
export type OpinionWord = {
  readonly id: string;
  readonly author: string;
  readonly body: string;
  readonly at: string;
  /** 저장소의 소유자 · 멤버 · 협업자인가 (봇은 아니다) */
  readonly trusted: boolean;
};

/** GitHub의 의견 하나: 줄에 단 스레드 · 리뷰의 본문 · PR의 일반 대화 */
export type Opinion = {
  readonly threadId: string;
  readonly kind: ReviewItemKind;
  readonly path: string;
  readonly line: number | null;
  readonly url: string;
  readonly resolved: boolean;
  /** "변경 요청"으로 낸 리뷰인가 */
  readonly wanted: boolean;
  readonly words: readonly OpinionWord[];
};

export type PullOpinions = {
  readonly open: boolean;
  readonly headSha: string;
  readonly opinions: readonly Opinion[];
};

/** 올릴 답글. since는 사람이 누른 때 (그 뒤에 올라간 같은 글이 있으면 이미 올린 것) */
export type OpinionReply = {
  readonly threadId: string;
  readonly kind: ReviewItemKind;
  readonly body: string;
  readonly since: string;
};

const WORD = 'id body createdAt url authorAssociation author { login __typename }';

const READ = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    state headRefOid
    reviewThreads(last: 100) { nodes {
      id isResolved path line originalLine
      first: comments(first: 1) { nodes { ${WORD} state } }
      last: comments(last: 20) { nodes { ${WORD} state } }
    } }
    reviews(last: 50) { nodes { ${WORD} state } }
    comments(last: 50) { nodes { ${WORD} } }
  } }
}`;

const STANDING = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    state headRefOid baseRefName mergeable
    reviewThreads(first: 100, after: $after) {
      nodes { isResolved comments(first: 1) { nodes { state } } }
      pageInfo { hasNextPage endCursor }
    }
    latestOpinionatedReviews(first: 100) { nodes { state } }
  } }
}`;

const SAID = 'nodes { id body createdAt viewerDidAuthor }';

const TALK = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) {
    id comments(last: 50) { ${SAID} }
  } }
}`;

const THREAD = `query($id: ID!) {
  node(id: $id) { ... on PullRequestReviewThread { comments(last: 50) { ${SAID} } } }
}`;

const ADD_THREAD = `mutation($id: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $id, body: $body }) {
    comment { id }
  }
}`;

const ADD_TALK = `mutation($id: ID!, $body: String!) {
  addComment(input: { subjectId: $id, body: $body }) { commentEdge { node { id } } }
}`;

// PR의 리뷰 의견 읽기와 답글 올리기 (O6b 2026-12-24, docs/허브.md 5x).
// 스레드가 해결됐는지는 GraphQL에만 있어 이 길만 GraphQL이다
export class ForgeOpinionGateway extends ForgeGateway {
  private static readonly BODY = 4000;
  private static readonly INSIDE = ['OWNER', 'MEMBER', 'COLLABORATOR'];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 줄바꿈 · 탭 말고는 DB가 받지 않는 것이 있다
  private static readonly CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;
  /** GitHub와 이 서버의 시계 차이 */
  private static readonly SKEW_MS = 60_000;

  static async of(source: ForgeSource, spaceId: string): Promise<ForgeOpinionGateway | null> {
    const token = await source.token(spaceId);
    // GitHub Enterprise: REST는 https://<호스트>/api/v3, GraphQL은 https://<호스트>/api/graphql
    return token ? new ForgeOpinionGateway(source.apiUrl.replace(/\/v3$/, ''), token) : null;
  }

  async opinions(repoUrl: string, number: number): Promise<PullOpinions> {
    const pull = await this.pullOf(READ, repoUrl, number);
    const threads = nodesOf(pull.reviewThreads).map((t): Opinion => {
      const words = [...nodesOf(t.first), ...nodesOf(t.last)]
        // 토큰 주인이 아직 내지 않은 리뷰의 말도 보인다
        .filter((w) => w.state !== 'PENDING')
        .filter((w, i, all) => all.findIndex((o) => o.id === w.id) === i);
      return {
        threadId: String(t.id),
        kind: 'line',
        path: String(t.path ?? '').slice(0, 500),
        line: Number(t.line ?? t.originalLine) || null,
        url: linkOf(words[0]),
        resolved: t.isResolved === true,
        wanted: false,
        words: words.map((w) => ForgeOpinionGateway.word(w)),
      };
    });
    const whole = (w: Json, kind: ReviewItemKind): Opinion => ({
      threadId: String(w.id),
      kind,
      path: '',
      line: null,
      url: linkOf(w),
      resolved: w.state === 'DISMISSED',
      wanted: w.state === 'CHANGES_REQUESTED',
      words: [ForgeOpinionGateway.word(w)],
    });
    const reviews = nodesOf(pull.reviews)
      .filter((r) => r.state !== 'PENDING')
      .map((r) => whole(r, 'review'));
    const talk = nodesOf(pull.comments).map((c) => whole(c, 'talk'));
    return {
      open: pull.state === 'OPEN',
      headSha: String(pull.headRefOid ?? ''),
      opinions: [...threads, ...reviews, ...talk].filter((o) => o.words.some((w) => w.body !== '')),
    };
  }

  /** 머지해도 되는지 볼 것 (O6c): 지금의 커밋 · 충돌 · 해결되지 않은 줄 의견과 "변경 요청"의 수 */
  async standing(repoUrl: string, number: number): Promise<Omit<PullFacts, 'checks'>> {
    let after: string | null = null;
    let unresolved = 0;
    for (;;) {
      const pull: Json = await this.pullOf(STANDING, repoUrl, number, { after });
      unresolved += nodesOf(pull.reviewThreads).filter(
        // 토큰 주인이 아직 내지 않은 리뷰의 스레드도 보인다
        (t) => t.isResolved !== true && nodesOf(t.comments)[0]?.state !== 'PENDING',
      ).length;
      const page = (pull.reviewThreads as Json | null)?.pageInfo as Json | null | undefined;
      if (page?.hasNextPage === true && typeof page.endCursor === 'string') {
        after = page.endCursor;
        continue;
      }
      const wanted = nodesOf(pull.latestOpinionatedReviews).filter(
        (r) => r.state === 'CHANGES_REQUESTED',
      ).length;
      return {
        open: pull.state === 'OPEN',
        headSha: String(pull.headRefOid ?? ''),
        base: String(pull.baseRefName ?? ''),
        mergeable: pull.mergeable === 'UNKNOWN' ? null : pull.mergeable !== 'CONFLICTING',
        blocking: unresolved + wanted,
      };
    }
  }

  /** 답글 하나를 올리고 그 id를 준다. 앞 차례에 올리고 적지 못했으면 올리지 않고 그것을 준다 */
  async reply(repoUrl: string, number: number, reply: OpinionReply): Promise<string> {
    if (reply.kind === 'line') {
      const { node } = (await this.ask(THREAD, { id: reply.threadId })) as { node: Json | null };
      if (!node) throw new ForgeRefused('GitHub에서 지워진 의견이에요');
      const before = ForgeOpinionGateway.posted(node, reply);
      if (before) return before;
      const made = await this.ask(ADD_THREAD, { id: reply.threadId, body: reply.body });
      return idOf((made.addPullRequestReviewThreadReply as Json | null)?.comment);
    }
    const pull = await this.pullOf(TALK, repoUrl, number);
    const before = ForgeOpinionGateway.posted(pull, reply);
    if (before) return before;
    const made = await this.ask(ADD_TALK, { id: pull.id, body: reply.body });
    return idOf(((made.addComment as Json | null)?.commentEdge as Json | null)?.node);
  }

  private async pullOf(
    query: string,
    repoUrl: string,
    number: number,
    more: Json = {},
  ): Promise<Json> {
    const [, , owner, name] = this.repoPath(repoUrl).split('/');
    const { repository } = await this.ask(query, { owner, name, number, ...more });
    const pull = (repository as Json | null)?.pullRequest as Json | null | undefined;
    if (!pull) throw new ForgeRefused('토큰으로 볼 수 없는 PR이에요');
    return pull;
  }

  /** 거절은 200에 errors로 온다. 횟수를 넘긴 것은 잠시 뒤 다시 하면 된다 */
  private async ask(query: string, variables: Json): Promise<Json> {
    try {
      const got = (await this.request('POST', '/graphql', { query, variables })) as {
        data?: Json | null;
        errors?: { message?: string; type?: string }[];
      };
      const said = got.errors?.[0];
      if (said) throw new ForgeRefused(`${said.type ?? ''} ${said.message ?? ''}`.trim());
      return got.data ?? {};
    } catch (error) {
      if (error instanceof ForgeRefused && /rate.?limit/i.test(error.message))
        throw new ExternalFailure('GitHub의 횟수 제한에 걸렸어요');
      throw error;
    }
  }

  private static posted(at: Json, reply: OpinionReply): string | null {
    const since = Date.parse(reply.since) - ForgeOpinionGateway.SKEW_MS;
    const same = nodesOf(at.comments).find(
      (c) =>
        c.viewerDidAuthor === true &&
        Date.parse(String(c.createdAt)) >= since &&
        plain(String(c.body)) === plain(reply.body),
    );
    return same ? String(same.id) : null;
  }

  private static word(w: Json): OpinionWord {
    const author = w.author as { login?: string; __typename?: string } | null;
    return {
      id: String(w.id),
      author: (author?.login ?? 'ghost').slice(0, 100),
      body: String(w.body ?? '')
        .replace(ForgeOpinionGateway.CONTROL, '')
        .trim()
        .slice(0, ForgeOpinionGateway.BODY)
        // 가운데서 잘린 글자
        .replace(/[\ud800-\udbff]$/, ''),
      at: String(w.createdAt),
      trusted:
        author?.__typename !== 'Bot' &&
        ForgeOpinionGateway.INSIDE.includes(String(w.authorAssociation)),
    };
  }
}

const nodesOf = (at: unknown): Json[] =>
  ((at as { nodes?: (Json | null)[] } | null)?.nodes ?? []).filter((n): n is Json => n !== null);

/** 화면의 링크로 쓰니 https만 */
function linkOf(w: Json | undefined): string {
  const url = String(w?.url ?? '');
  return /^https:\/\/\S+$/.test(url) && url.length <= 500 ? url : '';
}

function idOf(made: unknown): string {
  const id = (made as Json | null | undefined)?.id;
  if (typeof id !== 'string') throw new ForgeRefused('GitHub가 답글을 받지 않았어요');
  return id;
}

const plain = (text: string): string => text.replace(/\r\n/g, '\n').trim();
