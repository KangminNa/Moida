import { Injectable } from '@nestjs/common';
import { type Actor, Forbidden } from '../../platform';
import type { HubL2AnswerInput, HubL2AskInput, HubL2TakeInput } from './hub-l2.input';
import { HubL2AnswerView, HubL2TakeView } from './hub-l2.view';
import { HubL2Board } from './hub-l2-board';

// 서버의 빠른 모델 (T2 2026-12-18, docs/허브.md 4b장). DB에 쓰지 않아 트랜잭션이 없다 (RunLiveService와 같은 자리).
// 물음은 허브(그 허브의 연결)만 놓고, 꺼내 답하는 것은 서버 러너(기기 권한 server)만 한다: 코드 칸 · 다른 기기는 허브의 화면을 보지 못한다
@Injectable()
export class HubL2Service {
  constructor(private readonly board: HubL2Board) {}

  /** 허브의 l2.ask (연결이 hello를 마친 허브). 팀원의 컴퓨터에는 서버의 빠른 모델(관리자의 구독)이 없다 (O5a) */
  ask(actor: Actor, hubId: string, re: string, input: HubL2AskInput): void {
    if (actor.ownerId !== null) this.board.decline(hubId, re);
    else this.board.put(hubId, re, input.ask, Date.now());
  }

  async take(actor: Actor, input: HubL2TakeInput): Promise<HubL2TakeView> {
    HubL2Service.assertServer(actor);
    const asks = await this.board.take(input.limit, input.waitSeconds * 1000, Date.now());
    return new HubL2TakeView(asks);
  }

  answer(actor: Actor, input: HubL2AnswerInput): HubL2AnswerView {
    HubL2Service.assertServer(actor);
    return new HubL2AnswerView(this.board.answer(input.id, input.body));
  }

  private static assertServer(actor: Actor): void {
    if (!actor.onServer()) throw new Forbidden('server', '서버 러너만 할 수 있어요');
  }
}
