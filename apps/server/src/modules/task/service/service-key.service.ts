import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, SecretBox } from '../../platform';
import { ProjectQuery } from '../project/project.query';
import { SkillQuery } from '../skill/skill.query';
import { ServiceKey } from './service-key';
import type { CreateServiceKeyInput, UpdateServiceKeyInput } from './service-key.input';
import { ServiceKeyQuery } from './service-key.query';
import { ServiceKeyRepository } from './service-key.repository';
import { ServiceKeyMadeView, type ServiceKeyView } from './service-key.view';
import { ServiceQueue } from './service-queue';
import { ServiceRunRepository } from './service-run.repository';
import { ServiceSecret } from './service-secret.policy';

// 바깥 연결 키 쓰기 (docs/바깥연결.md, 2026-12-07): 관리자가 프로젝트마다 만들고 · 고치고 · 끊는다 (지우지 않는다)
@Injectable()
export class ServiceKeyService extends BaseService {
  constructor(
    db: Database,
    private readonly projects: ProjectQuery,
    private readonly keys: ServiceKeyQuery,
    private readonly skills: SkillQuery,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  /** 만든다 (프로젝트마다 살아 있는 키 5개). 같은 requestId는 처음 키 (원문 · 비밀 없이) */
  async create(
    actor: Actor,
    projectId: string,
    req: CreateServiceKeyInput,
  ): Promise<ServiceKeyMadeView> {
    actor.assertOwner();
    const space = actor.requireSpace();
    await this.projects.assertLive(actor, projectId);
    const endpoint = await this.keys.endpoint();
    return this.transaction(async (tx) => {
      const repo = new ServiceKeyRepository(tx);
      const before = await repo.sent(space, req.requestId);
      if (before) return new ServiceKeyMadeView(before.view(), null, null, null, endpoint);
      const now = new Date();
      const token = ServiceSecret.token();
      const fields = {
        spaceId: space,
        projectId,
        tokenHash: ServiceSecret.hashOf(token),
        requestId: req.requestId,
      };
      const key = ServiceKey.open(fields, req.fields, await repo.liveOf(projectId), now);
      await repo.save(key);
      const secret = key.webhookUrl === null ? null : ServiceSecret.webhookOf(this.box, key.id);
      const signing = ServiceSecret.requestOf(this.box, key.id);
      return new ServiceKeyMadeView(key.view(), token, signing, secret, endpoint);
    });
  }

  /** 이름 · 예산 · 웹훅 · 동시에 도는 수 · 기다리는 수를 고친다. 빈자리가 늘었으면 기다리던 요청을 연다 */
  async edit(actor: Actor, req: UpdateServiceKeyInput): Promise<ServiceKeyView> {
    actor.assertOwner();
    const space = actor.requireSpace();
    const prompts = await this.skills.prompts(actor, space);
    return this.transaction(async (tx) => {
      const repo = new ServiceKeyRepository(tx);
      const key = await repo.lock(space, req.id);
      key.assertVersion(req.version);
      key.edit(req.changes);
      await repo.save(key);
      await new ServiceQueue(tx).pump(key, prompts, new Date());
      return key.view();
    });
  }

  /** 끊는다: 그 뒤 키는 방문자와 같고, 기다리거나 도는 요청은 거둔다 */
  async revoke(actor: Actor, id: string): Promise<ServiceKeyView> {
    actor.assertOwner();
    const space = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new ServiceKeyRepository(tx);
      const key = await repo.lock(space, id);
      const now = new Date();
      key.revoke(now);
      await repo.save(key);
      const runs = new ServiceRunRepository(tx);
      await runs.lockQueue(key.id);
      const queue = new ServiceQueue(tx);
      for (const run of await runs.lockOpen(key.id)) await queue.cancel(run, now);
      return key.view();
    });
  }
}
