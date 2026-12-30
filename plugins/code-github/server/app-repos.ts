import {
  Actor,
  Command,
  Operation,
  type OwnCall,
  Read,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { assertAdminApp } from './app-pulls';
import type { ForgeSource } from './forge.gateway';
import { refused, registerRepo } from './github-repos';
import { pullForge } from './outside-pulls';

// Moida 앱에서 가져온 저장소 (2026-12-30, docs/허브.md 5d-7). 코드는 앱이 그 컴퓨터의 GitHub 로그인으로 이미 받았고,
// 여기서는 저장소와 프로젝트만 등록한다. 서버의 토큰으로 볼 수 있는 저장소만: 앱이 말한 이름을 그대로 믿지 않는다

/** 등록한 저장소와 그 프로젝트 */
class AppRepoView {
  constructor(
    private readonly repoId: string,
    private readonly projectId: string,
    private readonly created: boolean,
  ) {}

  toJSON() {
    return { repoId: this.repoId, projectId: this.projectId, created: this.created };
  }
}

/** POST /api/p/code-github/app/repos { repo: "owner/이름" } (앱): 저장소와 프로젝트 하나. 이미 있으면 그것 */
export class AppRepoAdd extends Read<{ repo: string }> {
  readonly name = 'appRepoAdd';
  readonly allow = Actor.HUB;

  constructor(
    private readonly forges: ForgeSource,
    private readonly own: OwnCall,
  ) {
    super();
  }

  input(raw: unknown): { repo: string } {
    return this.fields(raw, (f) => ({ repo: f.text('repo', 140).trim() }));
  }

  async run(_work: Work, actor: Actor, input: { repo: string }): Promise<AppRepoView> {
    assertAdminApp(actor, '프로젝트를 등록해요');
    const spaceId = actor.requireSpace();
    const forge = await pullForge(this.forges, spaceId);
    const { fullName, url, defaultBranch } = await forge.repo(input.repo).catch(refused);
    const kept = { spaceId, fullName, url, base: defaultBranch };
    return (await this.own('keepAppProject', kept)) as AppRepoView;
  }
}

type KeepInput = { spaceId: string; fullName: string; url: string; base: string };

/** 자기 동작: 저장소를 등록하고 (이미 있으면 그대로) 그 프로젝트를 연다 */
export class KeepAppProject extends Command<KeepInput> {
  readonly name = 'keepAppProject';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): KeepInput {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      fullName: f.text('fullName', 140),
      url: f.text('url', 500),
      base: f.text('base', 100),
    }));
  }

  async run(work: Work, _actor: Actor, input: KeepInput): Promise<AppRepoView> {
    const { repo } = await registerRepo(work, input.spaceId, input);
    const name = input.fullName.split('/').at(-1) ?? input.fullName;
    const { projectId, created } = await work.openProject(input.spaceId, name, repo.id);
    return new AppRepoView(repo.id, projectId, created);
  }
}
