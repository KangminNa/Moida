import { RuleViolation } from '../../platform';

/** 링크 판의 값 (item_versions.link jsonb) */
interface LinkValue {
  readonly kind: string;
  readonly url: string;
  readonly state: string | null;
}

// 코드 작업의 결과 링크 (C, docs/작업장.md 17장): PR · 미리 보기 · 브랜치를 결과물(종류 link)의 판으로.
// https 주소만 (아이디 · 비밀번호가 든 주소는 막는다). 상태가 바뀌면 새 판을 쌓는다 (open → merged)
export class ItemLink {
  static readonly KINDS: readonly string[] = ['pull_request', 'preview', 'branch'];
  static readonly STATES: readonly string[] = ['open', 'merged', 'closed', 'ready', 'failed'];
  private static readonly URL_MAX = 2000;

  /** 받은 값을 판의 link 칸으로. 틀리면 422 item_link */
  static check(kind: string, url: string, state: string | null): LinkValue {
    if (!ItemLink.KINDS.includes(kind))
      throw new RuleViolation('링크 종류는 pull_request · preview · branch 중 하나예요').because(
        'item_link',
      );
    if (state !== null && !ItemLink.STATES.includes(state))
      throw new RuleViolation('상태는 open · merged · closed · ready · failed 중 하나예요').because(
        'item_link',
      );
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (
      parsed === null ||
      url.length > ItemLink.URL_MAX ||
      parsed.protocol !== 'https:' ||
      parsed.username !== '' ||
      parsed.password !== ''
    )
      throw new RuleViolation('링크는 https 주소예요 (2000자까지)').because('item_link');
    return { kind, url: parsed.toString(), state };
  }
}
