import { Injectable } from '@nestjs/common';
import {
  type Actor,
  ChatTargets,
  Conflict,
  type DomainError,
  type FollowPushAsk,
  type FollowWork,
  HubFolders,
  RuleViolation,
} from '../../platform';
import { CheckQuery } from '../check/check.query';
import { HubQuery } from '../computer/hub.query';
import { HubLinks } from '../link/hub-links';
import { Workspace } from '../workspace/workspace';
import type { CodeStateInput, CodeValue } from './code.input';
import type { CodeShip } from './code.view';

/** 앱의 code.ask에서 물은 것마다 채우는 칸 */
type CodeAsk = {
  op:
    | 'changes'
    | 'pair'
    | 'tree'
    | 'read'
    | 'save'
    | 'discard'
    | 'ship'
    | 'commit'
    | 'push'
    | 'push_fix';
  path?: string | null;
  paths?: readonly string[];
  since?: string | null;
  find?: string | null;
  sha?: string;
  start?: string;
  text?: string;
};

// 코드 화면의 물음을 그 컴퓨터의 앱에 넘기고 답을 기다린다 (O3 2026-12-22, docs/허브.md 5o). 그 컴퓨터의 주인만.
// 파일 쓰기를 준 폴더와 그 안 저장소의 사본만. 앱도 같은 규칙을 다시 본다 (실제 경로 · 비밀 파일)
@Injectable()
export class CodeLink {
  private static readonly WAIT_MS = 20_000;
  private static readonly LATE = '컴퓨터가 답하지 않아요. Moida 앱이 최신인지 확인해 주세요';
  private static readonly SAID: Readonly<Record<string, string>> = {
    not_granted: '그 폴더에 파일 쓰기 권한이 없어요',
    no_folder: '컴퓨터에 없는 폴더예요',
    no_git: 'git이 없는 컴퓨터예요',
    not_a_repo: 'git 저장소가 아닌 폴더예요',
    not_found: '찾을 수 없는 파일이에요',
    not_file: '열 수 없는 파일이에요 (폴더나 폴더 밖을 가리키는 링크)',
    secret_file: '키 · 인증 정보 파일은 열지 않아요',
    too_large: '256KB보다 큰 파일이에요',
    not_text: '글로 읽을 수 없는 파일이에요',
    no_branch: '브랜치 위에 있지 않은 폴더예요. 브랜치를 만든 뒤에 해 주세요',
    nothing_to_commit: '커밋할 것이 없어요',
    no_identity: '그 컴퓨터의 git에 이름과 메일이 없어요 (git config user.name · user.email)',
    no_remote: '올릴 원격 저장소가 없어요 (origin)',
    default_branch: '기본 브랜치에는 올리지 않아요. 사본이나 다른 브랜치에서 해 주세요',
    push_login: '그 컴퓨터의 git이 원격 저장소에 로그인하지 못했어요',
  };

  constructor(
    private readonly hubs: HubQuery,
    private readonly links: HubLinks,
    private readonly targets: ChatTargets,
    private readonly checks: CheckQuery,
  ) {}

  /** 앱에 묻고 값을 받는다. 하지 못했으면 까닭을 오류로 */
  async ask<T extends CodeValue>(
    actor: Actor,
    hubId: string,
    rawDir: string,
    ask: CodeAsk,
    late = CodeLink.LATE,
  ): Promise<T> {
    actor.assertPerson();
    return this.send(actor, hubId, rawDir, ask, late, CodeLink.WAIT_MS);
  }

  /** CI 실패를 고친 회차의 커밋을 올린다 (O6a). 사람이 PR에서 켜 둔 것이라 앱의 연결로 부르고 권한은 같게 본다 */
  followPush(
    app: Actor,
    hubId: string,
    dir: string,
    { branch, from, repo, start, to }: FollowPushAsk & FollowWork,
    ms: number,
  ): Promise<{ ship: CodeShip }> {
    const ask = { op: 'push_fix', find: branch, since: from, start, sha: to, text: repo } as const;
    return this.send(app, hubId, dir, ask, CodeLink.LATE, ms);
  }

  private async send<T extends CodeValue>(
    actor: Actor,
    hubId: string,
    rawDir: string,
    ask: CodeAsk,
    late: string,
    ms: number,
  ): Promise<T> {
    const dir = HubFolders.normalize(rawDir);
    const { hub, grants } = await this.hubs.gateOf(actor, hubId);
    const folders = grants
      .filter((g) => g.hand === 'files' && g.local_off_at === null)
      .map((g) => ({ path: g.target, mode: g.mode }));
    Workspace.assertGranted(folders, dir);
    if (!this.links.online(hubId))
      throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    if (hub.paused)
      throw new Conflict('멈춰 둔 컴퓨터예요. 다시 켜면 볼 수 있어요').because('paused');
    const empty = { path: null, paths: [], since: null, find: null, sha: null, text: null };
    const answer = await this.links.ask<CodeStateInput>(
      hubId,
      'code.ask',
      { ...empty, ...ask, dir },
      ms,
    );
    if (answer === null) throw new Conflict(late).because('no_answer');
    if (answer.refused !== null) throw CodeLink.refusal(answer.refused, answer.message);
    return answer.value as T;
  }

  /** 테스트가 도는 폴더에는 쓰지 않는다 (O4c): 끝나면 테스트가 남긴 것을 되돌린다 */
  assertQuiet(actor: Actor, hubId: string, dir: string): Promise<void> {
    return this.checks.assertQuiet(actor, hubId, dir);
  }

  /** Moda가 일하거나 테스트가 도는 폴더는 되돌리거나 커밋하거나 올리지 않는다 */
  async assertIdle(actor: Actor, hubId: string, dir: string): Promise<void> {
    await this.assertQuiet(actor, hubId, dir);
    if (await this.working(actor, hubId, dir))
      throw new Conflict('Moda가 이 폴더에서 일하는 중이에요. 끝난 뒤에 해 주세요').because(
        'moda_working',
      );
  }

  /** Moda가 지금 그 폴더(겹치는 폴더)에서 일하는가 */
  async working(actor: Actor, hubId: string, rawDir: string): Promise<boolean> {
    const dir = HubFolders.normalize(rawDir);
    const dirs = await this.targets.workingIn(actor.requireSpace(), hubId);
    return dirs.some((d) => HubFolders.covers(d, dir) || HubFolders.covers(dir, d));
  }

  private static refusal(code: string, message: string | null): DomainError {
    if (code === 'file_changed')
      return new Conflict('그사이 바뀐 파일이에요. 바뀐 내용과 견줘 주세요').because(code);
    if (code === 'push_behind')
      return new Conflict(
        '원격 브랜치에 이 컴퓨터에 없는 커밋이 있어요. 가져와 합친 뒤에 올려 주세요',
      ).because(code);
    const said = CodeLink.SAID[code] ?? `컴퓨터에서 하지 못했어요. ${message ?? ''}`.trim();
    return new RuleViolation(said).because(code);
  }
}
