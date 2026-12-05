import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Forbidden, StaleVersion } from '../../platform';
import { LetterClock } from '../letter/letter-clock.policy';
import { QuotaRepository } from '../quota/quota.repository';
import { Collect } from './collect';
import type { FinishCollectInput, TopicAddInput, TopicChangeInput } from './collect.input';
import type { DailyCell } from './collect.query';
import { CollectRepository } from './collect.repository';
import { FinishedCollectView, type TopicView } from './collect.view';
import { Topic } from './topic';
import { TopicRepository } from './topic.repository';

// 수집 · 주제 칸 쓰기 (docs/검색.md 13e · 17장). 수집과 칸은 함께 바뀌는 묶음이다 (수집을 마치면 새 칸이 생긴다).
//   리서처 에이전트(그 수집의 작업 토큰): 마치기 → 넣은 카드 수를 적고, 칸이 없던 수집이면 그 (카테고리, 지역)을 후보 칸으로
//   관리자: 칸 켜기 · 내리기.  서버(SearchCollectJob): 매일 칸 수집 열기(하루 수집 한도의 80%까지) · 1시간 지난 수집 끝내기
@Injectable()
export class CollectService extends BaseService {
  /** 하루 수집 한도 중 매일 수집이 쓰는 몫 (나머지는 요청 글) */
  static readonly DAILY_SHARE = 0.8;

  constructor(db: Database) {
    super(db);
  }

  /** 수집 마치기 (MCP finish_collect) */
  finish(actor: Actor, req: FinishCollectInput): Promise<FinishedCollectView> {
    const taskId = actor.runTask();
    if (taskId === null || !actor.mayRead(req.collectId))
      throw new Forbidden('collect', '이 수집의 작업 토큰이 아니에요');
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new CollectRepository(tx);
      const collect = await repo.lock(spaceId, req.collectId);
      const now = new Date();
      collect.assertCollecting(now);
      collect.takenBy(taskId);
      let topic: Topic | null = null;
      if (collect.topicId === null && req.category !== '') {
        const topics = new TopicRepository(tx);
        topic = await topics.cell(spaceId, req.category, req.region);
        if (!topic) {
          topic = Topic.open(
            { spaceId, category: req.category, region: req.region, createdBy: 'ai' },
            now,
          );
          await topics.save(topic);
        }
      }
      const cards = await repo.cardsOf(collect.id);
      collect.finish(cards, req.note, topic?.id ?? null, now);
      await repo.save(collect);
      return new FinishedCollectView(cards, topic ? { id: topic.id, status: topic.status } : null);
    });
  }

  /** 주제 칸 더하기 (관리자, 바로 active). 이미 있는 칸이면 그대로 돌려준다 */
  addTopic(actor: Actor, req: TopicAddInput): Promise<TopicView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new TopicRepository(tx);
      const found = await repo.cell(spaceId, req.category, req.region);
      if (found) return found.view();
      const topic = Topic.open(
        { spaceId, category: req.category, region: req.region, createdBy: 'owner' },
        new Date(),
      );
      await repo.save(topic);
      return topic.view();
    });
  }

  /** 주제 칸 켜기 · 후보로 · 내리기 (관리자) */
  changeTopic(actor: Actor, req: TopicChangeInput): Promise<TopicView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new TopicRepository(tx);
      const topic = await repo.lock(spaceId, req.id);
      if (topic.version !== req.version)
        throw new StaleVersion('다른 곳에서 먼저 바뀌었어요. 새로 불러온 뒤 다시 해 주세요');
      topic.change(req.status);
      await repo.save(topic);
      return topic.view();
    });
  }

  /** 매일 칸 수집을 연다: 차례대로, 오늘 매일 몫이 남은 만큼. 연 수 */
  async openDaily(
    actor: Actor,
    spaceId: string,
    cells: readonly DailyCell[],
    now: Date,
  ): Promise<number> {
    actor.assertOwnerOrSystem();
    const slot = LetterClock.slot(now);
    let opened = 0;
    for (const cell of cells) {
      const ok = await this.transaction(async (tx) => {
        const repo = new CollectRepository(tx);
        const limit = (await new QuotaRepository(tx).numbers(spaceId)).collectsDaily;
        if (
          (await repo.openedToday(spaceId, now)).daily >=
          Math.floor(limit * CollectService.DAILY_SHARE)
        )
          return 'full';
        await repo.lockCell(spaceId, cell.topicId, cell.key);
        if (await repo.dailyDone(spaceId, cell.topicId, cell.key, slot)) return 'skip';
        if (await repo.running(spaceId, cell.topicId, cell.key, now)) return 'skip';
        const reading = {
          categories: cell.category === '' ? [] : [cell.category],
          region: cell.region || null,
        };
        await repo.save(
          Collect.open(
            {
              spaceId,
              topicId: cell.topicId,
              key: cell.key,
              q: cell.q.slice(0, 200),
              reading,
              why: 'daily',
              slot,
            },
            now,
          ),
        );
        return 'opened';
      });
      if (ok === 'full') break;
      if (ok === 'opened') opened++;
    }
    return opened;
  }

  /** 1시간 안에 끝나지 않은 수집을 failed로 (그사이 넣은 카드는 남는다) */
  async expire(actor: Actor, spaceId: string, now: Date): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const repo = new CollectRepository(tx);
      const overdue = await repo.overdue(spaceId, now);
      for (const collect of overdue) {
        collect.expire(await repo.cardsOf(collect.id), now);
        await repo.save(collect);
      }
      return overdue.length;
    });
  }
}
