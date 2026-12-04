import { BaseEntity, DomainEvent, TableEntity } from '../../platform';
import type { LoopRunKind, LoopRunNew, LoopRunRow } from '../search.tables';
import { LoopRunView } from './loop.view';

/** 판정 일이 받는 표본: 질문 열쇠마다 질문 글 · 판정할 카드 */
export interface JudgeBatchLine {
  readonly key: string;
  readonly q: string;
  readonly cardIds: readonly string[];
}

// 루프 일 한 줄 (search.loop_runs, docs/검색.md 6장 · 13c): 공간 · 종류마다 하루(Asia/Seoul) 한 번.
//   judge  판정 일 (AI). 열 때 표본(batch)을 정하고 일 요청 이벤트(task.task.requested kind search_judge)를 같은 트랜잭션에
//   tune   제안 일 (AI). 열 때 일 요청 이벤트(kind search_tune). 표본은 도구가 읽을 때 계산한다
//   credit 도움 · 해로움 세기 (서버, AI 없음). 열 때 바로 끝난다
// 담당은 비운다: task-kinds.json의 agent lead로 대표(Moda)가 맡는다. payload의 runId는 작업 토큰의 읽기 허락이 되어(reads)
// 그 토큰은 이 루프 일 하나에만 닿는다. OVERDUE_MS 안에 끝나지 않으면 판정이 하나라도 있으면 done, 없으면 failed
export class LoopRun extends TableEntity<LoopRunRow, LoopRunNew> {
  static readonly OVERDUE_MS = 30 * 60_000;
  private static readonly KINDS: Readonly<Record<'judge' | 'tune', string>> = {
    judge: 'search_judge',
    tune: 'search_tune',
  };
  /** 급하지 않은 일: 사람이 기다리는 일 · 대화보다 뒤 */
  private static readonly PRIORITY = -6;
  private static readonly TITLES: Readonly<Record<'judge' | 'tune', string>> = {
    judge: '검색 판정',
    tune: '검색 규칙 · 가중치 제안',
  };

  static open(
    fields: {
      spaceId: string;
      kind: LoopRunKind;
      day: string;
      batch: readonly JudgeBatchLine[];
      result?: Readonly<Record<string, unknown>>;
    },
    now: Date,
  ): LoopRun {
    const server = fields.kind === 'credit';
    const run = new LoopRun(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        kind: fields.kind,
        day: fields.day,
        status: server ? 'done' : 'open',
        batch: fields.batch.map((b) => ({ key: b.key, q: b.q, cardIds: [...b.cardIds] })),
        result: { ...(fields.result ?? {}) },
        created_at: now,
        done_at: server ? now : null,
      },
      true,
    );
    if (fields.kind !== 'credit') {
      const kind = fields.kind;
      run.record(
        new DomainEvent('task.task.requested', 1, fields.spaceId, {
          requestId: `search-${kind}:${run.id}`,
          kind: LoopRun.KINDS[kind],
          title: `${LoopRun.TITLES[kind]} ${fields.day}`,
          instruction: `${LoopRun.TITLES[kind]} 일 하나를 해요. run_id: ${run.id}`,
          payload: { runId: run.id },
          priority: LoopRun.PRIORITY,
        }),
      );
    }
    return run;
  }

  static restore(row: LoopRunRow): LoopRun {
    return new LoopRun(row);
  }

  /** 열린 채로 시간이 지났나 */
  overdue(now: Date): boolean {
    return (
      this.row.status === 'open' &&
      now.getTime() - this.row.created_at.getTime() > LoopRun.OVERDUE_MS
    );
  }

  view(): LoopRunView {
    return new LoopRunView(this.row);
  }

  /** 판정 일이 끝났나: 표본을 다 판정했거나 시간이 지남 */
  judgeOver(judged: number, now: Date): boolean {
    const total = (this.row.batch as JudgeBatchLine[]).reduce((n, b) => n + b.cardIds.length, 0);
    return judged >= total || this.overdue(now);
  }

  /** 제안 일이 끝났나: AI가 견주기를 열었거나 시간이 지남 */
  tuneOver(trialId: string | null, now: Date): boolean {
    return trialId !== null || this.overdue(now);
  }

  /** 끝: 한 것이 있으면 done, 없으면 failed. result에 요약 (이미 끝났으면 그대로) */
  settle(did: boolean, result: Readonly<Record<string, unknown>>, now: Date): void {
    if (this.row.status !== 'open') return;
    this.put('status', did ? 'done' : 'failed');
    this.put('result', { ...(this.row.result as object), ...result });
    this.put('done_at', now);
  }
}
