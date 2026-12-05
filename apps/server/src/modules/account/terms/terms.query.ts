import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import type { TermRow } from '../account.tables';
import { TermsNowView, TermView } from './terms.view';

/** 지금 판 번호 둘 (없으면 null) */
export interface TermsVersions {
  readonly terms: number | null;
  readonly privacy: number | null;
}

// 약관 읽기 (docs/작업장.md 12.1): 누구나 기본 도메인 공간의 지금 판을 읽는다 (로그인 없이). 가입은 지금 판 번호로 동의를 본다
@Injectable()
export class TermsQuery extends BaseQuery {
  /** 누구나: 관리자는 자기 공간, 아니면 기본 도메인의 공간 */
  async now(actor: Actor, siteSpaceId: string | null): Promise<TermsNowView> {
    const spaceId = actor.spaceId ?? siteSpaceId;
    if (spaceId === null) throw new NotFound('없는 주소예요');
    const rows = await this.latest(spaceId);
    const of = (kind: string) => {
      const row = rows.find((r) => r.kind === kind);
      return row ? new TermView(row) : null;
    };
    return new TermsNowView(of('terms'), of('privacy'));
  }

  /** 가입 확인에 쓰는 지금 판 번호 */
  async versions(spaceId: string): Promise<TermsVersions> {
    const rows = await this.latest(spaceId);
    return {
      terms: rows.find((r) => r.kind === 'terms')?.version ?? null,
      privacy: rows.find((r) => r.kind === 'privacy')?.version ?? null,
    };
  }

  private latest(spaceId: string): Promise<TermRow[]> {
    return this.sql<TermRow[]>`
      SELECT DISTINCT ON (kind) * FROM account.terms
      WHERE space_id = ${spaceId} ORDER BY kind, version DESC`;
  }
}
