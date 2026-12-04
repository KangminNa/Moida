import { Injectable } from '@nestjs/common';
import { BaseQuery, Database, NotFound, SecretBox } from '../../platform';
import { subscriptions } from '../search.schema';
import type { UnsubscribeInput } from './subscription.input';
import { UnsubscribeView } from './subscription.view';
import { UnsubscribeToken } from './unsubscribe-token.policy';

// 해지 링크로 연 화면의 읽기 (docs/검색.md 13d): 서명이 맞는 링크만 그 구독의 질문 · 상태를 본다.
// 요청자가 없는 읽기다: 링크 자체가 그 구독 하나의 허락이라 Actor 대신 서명을 확인한다
@Injectable()
export class UnsubscribeQuery extends BaseQuery {
  private readonly tokens: UnsubscribeToken;

  constructor(db: Database, box: SecretBox) {
    super(db);
    this.tokens = new UnsubscribeToken(box);
  }

  async look(req: UnsubscribeInput): Promise<UnsubscribeView> {
    const id = this.tokens.open(req.token);
    const row = id === null ? null : await this.row(subscriptions, { id });
    if (!row) throw new NotFound('없는 구독이에요');
    return new UnsubscribeView(row);
  }
}
