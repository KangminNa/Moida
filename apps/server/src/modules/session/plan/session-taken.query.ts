import { Injectable } from '@nestjs/common';
import { BaseQuery, ChatTargets, Database } from '../../platform';

// 이어받은 원본의 세션 (O5c 2026-12-23, docs/팀.md 8장): 앞 이야기는 정한 회차까지만 대화에 붙어 있다.
// 자동으로 고르는 지난 세션에 원본이 다시 들어오면 그 뒤 회차까지 섞이므로 뺀다
@Injectable()
export class SessionTakenQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly targets: ChatTargets,
  ) {
    super(db);
  }

  async of(spaceId: string, chatId: string | null): Promise<readonly string[]> {
    if (chatId === null) return [];
    const { chatIds, sessionIds } = await this.targets.takenBy(spaceId, chatId);
    if (chatIds.length + sessionIds.length === 0) return [];
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM session.sessions WHERE space_id = ${spaceId}
         AND (id = ANY(${sessionIds as string[]}::uuid[]) OR chat_id = ANY(${chatIds as string[]}::uuid[]))`;
    return rows.map((r) => r.id);
  }
}
