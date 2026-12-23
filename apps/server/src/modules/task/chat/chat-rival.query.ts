import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { PartCopy } from '../task/part-copy.policy';
import type { RivalTurnInput } from './chat-rival.input';
import { ChatRival, type RivalOption, type RivalRow } from './chat-rival.policy';
import { ChatRivalRepository } from './chat-rival.repository';
import { ChatRivalsView, type RivalLine } from './chat-rival.view';

// 후보 견주기 (O4b, docs/허브.md 5t). 바뀐 파일은 여기 없다: 화면이 그 사본의 변경(api/hubs/:id/changes)을 읽는다
@Injectable()
export class ChatRivalQuery extends BaseQuery {
  async get(actor: Actor, { id, turn }: RivalTurnInput): Promise<ChatRivalsView> {
    actor.assertOwner();
    const store = new ChatRivalRepository(this.sql);
    const row = await store.rivalTurn(actor.requireSpace(), id, turn);
    const mark = ChatRival.of(row?.payload);
    if (!row || !mark) throw new NotFound('후보를 맡긴 회차가 아니에요');
    const rows = await store.rivalRows(row.id);
    const now = new Date();
    const lines = mark.options.map((o, i) => ChatRivalQuery.line(o, rows[i] ?? null, now));
    return new ChatRivalsView(row, lines, mark.picked);
  }

  private static line(option: RivalOption, row: RivalRow | null, now: Date): RivalLine {
    const part = PartCopy.of(row?.payload);
    const text = ChatRival.textOf(row?.result);
    const end = row?.finished_at ?? now;
    return {
      taskId: row?.id ?? null,
      name: ChatRival.nameOf(option),
      ...option,
      status: row?.status ?? 'queued',
      text: text.slice(0, 4000),
      error: ChatRival.errorOf(row?.result),
      tests: ChatRival.testsOf(text),
      seconds: row?.started_at
        ? Math.max(0, Math.round((end.getTime() - row.started_at.getTime()) / 1000))
        : null,
      tokens: Number(row?.tokens ?? 0),
      copy: part?.id ?? null,
      branch: row === null ? null : ChatRival.branchOf(row),
      merge: part?.merge ?? null,
      note: part?.error ?? null,
    };
  }
}
