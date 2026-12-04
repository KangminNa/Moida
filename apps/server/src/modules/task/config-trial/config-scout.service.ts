import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Idempotency,
  RuleViolation,
  SystemActor,
} from '../../platform';
import { GoldenQuery } from '../golden/golden.query';
import { SkillQuery } from '../skill/skill.query';
import { CreateTaskInput } from '../task/task.input';
import { TaskService } from '../task/task.service';
import { ConfigScout } from './config-scout.policy';
import { ConfigTrialQuery } from './config-trial.query';

// 설정 견주기 제안 살피기 (docs/운영.md 13.6 P7 마무리): 관리자의 대화 회차가 끝날 때(GoldenHandler) 공간 · 주마다 한 번,
// 새 CLI 버전 · 아직 쓰지 않는 모델 · 더하지 않은 추천 커넥터가 보이면 Moda 에이전트에게 판단 일 하나 (틀 config-scout).
// Moda는 그 일에서 task_trial_propose로 제안만 한다: 견주기 실행(사용량이 드는 일)은 관리자가 승인한 뒤에만 돈다.
// 같은 주는 Idempotency(config_scout)와 request_id(config-scout:<공간>:<주>)로 한 번만. 두 번 불려도 같다
@Injectable()
export class ConfigScoutService extends BaseService {
  constructor(
    db: Database,
    private readonly golden: GoldenQuery,
    private readonly trials: ConfigTrialQuery,
    private readonly skills: SkillQuery,
    private readonly tasks: TaskService,
  ) {
    super(db);
  }

  async scout(actor: Actor, spaceId: string, now: Date): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new RuleViolation('서버 자신만 불러요');
    const requestId = ConfigScout.requestId(spaceId, now);
    const lead = await this.golden.leadOf(actor, spaceId);
    if (lead === null || (await this.golden.requested(actor, spaceId, requestId))) return;
    const facts = await this.trials.scoutFacts(actor, spaceId, now);
    const signals = ConfigScout.signals(facts);
    if (ConfigScout.empty(signals)) return;
    const first = await this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, requestId, ConfigScout.ONCE);
      if (await once.previous()) return false;
      await once.remember({ requestId });
      return true;
    });
    if (!first) return;
    const instruction = (await this.skills.prompts(actor, spaceId)).fill('config-scout', {
      cli: signals.cli.join('\n') || null,
      models: signals.models.join('\n') || null,
      presets: signals.presets.join('\n') || null,
      agents: ConfigScout.agentLines(facts.agents) || '- 없음',
      open: ConfigScout.openLines(facts.open),
    });
    await this.tasks.request(
      actor,
      spaceId,
      CreateTaskInput.from({
        requestId,
        agentId: lead,
        title: '설정 견주기 제안 살피기',
        instruction,
        priority: ConfigScout.PRIORITY,
        payload: { scout: { seen: signals.seen } },
      }),
    );
  }
}
