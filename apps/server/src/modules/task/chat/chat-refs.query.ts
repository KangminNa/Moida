import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, LibraryQuery } from '../../platform';
import { OutputQuery } from '../output/output.query';
import { type RefPick, TaskRefs } from '../task/task-refs.policy';

// 대화에 붙인 참조가 정말 있는 것인지 (콘솔 · Moida 앱). 보내기의 트랜잭션 밖에서 읽는다.
// 보관함의 파일 · 스크랩은 관리자만 붙이고, 사진 · 주소 · 지난 세션은 팀원도 붙인다
@Injectable()
export class ChatRefsQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly library: LibraryQuery,
    private readonly outputs: OutputQuery,
  ) {
    super(db);
  }

  /** 없거나 휴지통에 있는 것이 있으면 RuleViolation */
  async resolve(actor: Actor, picks: readonly RefPick[]): Promise<TaskRefs> {
    const photos = await this.outputs.photos(actor, TaskRefs.outputIdsOf(picks));
    const images = new Set(photos.map((p) => p.id));
    const kept = TaskRefs.idsOf(picks);
    if (kept.every((id) => images.has(id))) {
      const found = photos.map(({ id, name }) => {
        return { kind: 'output', id, title: name, visibility: 'private', url: null };
      });
      return TaskRefs.resolve(picks, found, images);
    }
    return TaskRefs.resolve(picks, await this.library.describe(actor, kept), images);
  }

  /** 사진만 (MCP ask_agent의 images) */
  photos(actor: Actor, ids: readonly string[]): Promise<TaskRefs> {
    return this.resolve(
      actor,
      ids.map((id) => ({ kind: 'output', id, url: null, browser: false })),
    );
  }
}
