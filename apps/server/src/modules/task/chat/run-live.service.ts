import { Injectable } from '@nestjs/common';
import type { Actor } from '../../platform';
import type { RunLiveInput } from './run-live.input';
import { RunLiveQuery } from './run-live.query';
import { RunLiveKeptView } from './run-live.view';
import { RunLiveBoard } from './run-live-board';

// 실시간 보기 (2026-12-10, "대화가 끊겨 · 생각하는 거 작업하는 거 보게"). DB에 쓰지 않아 트랜잭션이 없다:
// 러너가 보낸 모습을 판(RunLiveBoard, 메모리)에 놓고, 관리자의 대화 화면이 SSE(RunLiveQuery.stream)로 받는다.
// 임대를 늘리지 않는다 (임대는 report_progress가 늘린다). 버전도 올리지 않는다.
@Injectable()
export class RunLiveService {
  constructor(
    private readonly query: RunLiveQuery,
    private readonly board: RunLiveBoard,
  ) {}

  /** run_live: 임대를 쥔 러너만. 대화의 일이 아니면 놓지 않는다 (kept false) */
  async keep(actor: Actor, input: RunLiveInput): Promise<RunLiveKeptView> {
    const place = await this.query.place(actor, input.taskId);
    if (!place) return new RunLiveKeptView(false, false);
    const { text, thinking, doing } = input;
    return new RunLiveKeptView(
      this.board.put(place, input.taskId, { text, thinking, doing }, new Date()),
      true,
    );
  }
}
