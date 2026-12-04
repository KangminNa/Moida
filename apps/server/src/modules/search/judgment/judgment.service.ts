import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  NotFound,
  RuleViolation,
} from '../../platform';
import { LoopQuery } from '../loop/loop.query';
import { Judgment } from './judgment';
import type { OwnerJudgmentInput, SaveJudgmentsInput } from './judgment.input';
import { JudgmentRepository } from './judgment.repository';
import { JudgmentsSavedView } from './judgment.view';

// 판정 쓰기 (docs/검색.md 6.2 · 13c). 추가만 한다.
// 판정 일(MCP save_judgments): 그 루프 일의 작업 토큰만, 표본 안의 (열쇠, 카드)만 (밖이면 422 outside_batch).
// 관리자(POST api/search/judgments): 공간의 카드면 어느 질문이든. 사람 판정은 AI 판정을 덮지 않고 앞선다 (원칙 3)
@Injectable()
export class JudgmentService extends BaseService {
  constructor(
    db: Database,
    private readonly loops: LoopQuery,
  ) {
    super(db);
  }

  async saveByAgent(actor: Actor, req: SaveJudgmentsInput): Promise<JudgmentsSavedView> {
    const taskId = actor.runTask();
    if (taskId === null || !actor.mayRead(req.runId))
      throw new Forbidden('run', '이 판정 일의 작업 토큰이 아니에요');
    const { spaceId, pairs } = await this.loops.batchPairs(actor, req.runId);
    const outside = req.items.filter((i) => !pairs.get(i.key)?.has(i.cardId));
    if (outside.length > 0)
      throw new RuleViolation(`표본 밖의 판정이 ${outside.length}개 있어요`).because(
        'outside_batch',
      );
    const now = new Date();
    await this.transaction(async (tx) => {
      const store = new JudgmentRepository(tx);
      for (const item of req.items)
        await store.save(Judgment.open({ spaceId, ...item, judgedBy: 'ai', taskId }, now));
    });
    return new JudgmentsSavedView(req.items.length);
  }

  async saveByOwner(actor: Actor, req: OwnerJudgmentInput): Promise<JudgmentsSavedView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const store = new JudgmentRepository(tx);
      if (!(await store.cardInSpace(spaceId, req.cardId))) throw new NotFound('카드가 없어요');
      await store.save(
        Judgment.open(
          {
            spaceId,
            key: req.key,
            cardId: req.cardId,
            grade: req.grade,
            judgedBy: 'owner',
            taskId: null,
          },
          new Date(),
        ),
      );
    });
    return new JudgmentsSavedView(1);
  }
}
