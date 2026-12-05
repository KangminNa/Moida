import { RuleViolation } from '../../platform';
import type { PublishSource } from './publish.repository';

// 보낼 본문 (작업장 W4c, docs/작업장.md 15.3, AI 없음): 글은 첫 문단 + 그 버전의 마크다운, 카드뉴스는 첫 문단 + 장(대상이 링크로 붙인다).
// 그 밖의 결과물(파일 · 시안 · Penpot)은 보내지 않는다 (422 not_publishable). 회차 본문은 2만 자까지라 글은 BODY_MAX로 막는다
export class PublishDraft {
  /** 글 본문 한도 (첫 문단 · 장 링크 몫을 뺀 값) */
  static readonly BODY_MAX = 16_000;

  /** 보낼 수 있는 결과물인가. 아니면 422 not_publishable */
  static assertPublishable(source: PublishSource): void {
    if (source.kind !== 'post' && source.kind !== 'card')
      throw new RuleViolation('글 · 카드뉴스만 보낼 수 있어요').because('not_publishable');
    if (source.kind === 'post' && (source.body ?? '').length > PublishDraft.BODY_MAX)
      throw new RuleViolation(
        `보낼 글은 ${PublishDraft.BODY_MAX.toLocaleString('ko-KR')}자까지예요`,
      ).because('publish_too_long');
  }

  /** 메일 본문 (마크다운) */
  static markdown(source: PublishSource, intro: string): string {
    const parts = [intro.trim()];
    if (source.kind === 'post') parts.push((source.body ?? '').trim());
    return parts.filter((p) => p !== '').join('\n\n');
  }
}
