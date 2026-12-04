import { Injectable } from '@nestjs/common';
import { Actor, BaseService, Forbidden, Idempotency, RuleViolation } from '../../platform';
import { UseCharge } from '../quota/use-charge';
import { Article } from './article';
import type { SaveArticleInput } from './article.input';
import { ArticleRepository } from './article.repository';
import { SavedArticleView } from './article.view';
import { WriteRepository } from './write.repository';

// 글 저장 (MCP save_article, docs/검색.md 13b): 그 글 일의 작업 토큰만 (task-kinds.json의 reads가 writeId를 봉인한다).
// 검사(ArticleCheck)에 떨어지면 그 까닭을 글 일에 적고 한 번 더 받는다: 적는 것은 커밋하고 오류는 그 뒤에 던진다.
// 지나면 글을 쌓고 글 일을 끝내고, 그 글 일을 연 사람의 몫을 같은 트랜잭션에서 센다 (UseCharge). 같은 request_id는 한 번
@Injectable()
export class ArticleService extends BaseService {
  private static readonly SAVE = 'search_article_save';

  async save(actor: Actor, req: SaveArticleInput): Promise<SavedArticleView> {
    const taskId = actor.runTask();
    if (taskId === null) throw new Forbidden(Actor.AGENT);
    if (!actor.mayRead(req.writeId))
      throw new Forbidden('write', '이 글 일의 작업 토큰이 아니에요');
    const spaceId = actor.requireSpace();
    const outcome = await this.transaction(
      async (tx): Promise<{ articleId: string } | { miss: RuleViolation }> => {
        const once = new Idempotency(tx, taskId, req.requestId, ArticleService.SAVE);
        const before = await once.previous();
        if (before) return { articleId: String(before.articleId) };
        const writes = new WriteRepository(tx);
        const articles = new ArticleRepository(tx);
        const write = await writes.lock(spaceId, req.writeId);
        const now = new Date();
        write.assertWriting(now);
        const cards = await articles.populationCards(spaceId, write.populationHash);
        const reading = await articles.readingOf(spaceId, write.key, write.populationHash);
        let article: Article;
        try {
          article = Article.write(write, req.body, cards, reading, now);
        } catch (e) {
          if (!(e instanceof RuleViolation)) throw e;
          write.miss([e.message, ...e.problems].join(' / '), now);
          await writes.save(write);
          return { miss: e };
        }
        const same = await articles.cached(spaceId, write.key, write.populationHash);
        const articleId = same?.id ?? article.id;
        if (!same) await articles.save(article);
        write.finish(articleId, now);
        await writes.save(write);
        if (write.readerId !== null) {
          const charge = new UseCharge(tx, spaceId);
          const pay = await charge.payable(write.readerId, write.key, now, write.id);
          // 연 때 몫을 미리 잡았다: 그사이 다 썼어도 이 글은 이번 주 몫으로 센다
          if (pay !== 'counted')
            await charge.charge(write.readerId, write.key, articleId, pay ?? 'weekly', now);
        }
        await once.remember({ articleId });
        return { articleId };
      },
    );
    if ('miss' in outcome) throw outcome.miss;
    return new SavedArticleView(outcome.articleId);
  }
}
