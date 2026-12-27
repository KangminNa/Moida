import { RuleViolation } from '../../platform';

// 규칙으로 남겨도 되는 글인가 (docs/세션.md 12장). 모델의 답은 믿지 않고 서버가 다시 본다.
// 세션에는 붙여 넣은 글도 있어, 붙여 넣은 글이 규칙이 되면 다음 세션마다 AI에게 간다: 좁게 받는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 규칙 한 곳
export class SessionRulePolicy {
  static readonly RULE_MAX = 200;
  static readonly SAID_MAX = 200;
  /** 이만큼의 대화에서 말하면 켠다 */
  static readonly TALKS = 2;
  /** 이보다 긴 말은 붙여 넣은 글일 수 있어, 한 번 말한 것으로는 켜지 않는다 */
  private static readonly TYPED_MAX = 500;
  private static readonly DIR = 'dir:';

  private static readonly ALWAYS =
    /항상|앞으로|언제나|매번|절대|자꾸|always|never|from now on|every time/i;
  /** 사람이 승인하는 일 (AGENTS.md 원칙 7 · 8). 동사는 활용형까지 (지울 · 보낸 · 합쳐) */
  private static readonly GUARDED =
    /머지|병합|합[치친칠침쳐쳤]|merge|push|푸시|커밋|\bmain\b|master|배포|deploy|발행|게시|전송|보[내낼낸냄냈]|메일|삭제|지[우울운움워웠]|delete|remove|\brm\b|결제|송금|구매|주문|로그인|비밀번호|토큰|시크릿|password|token|secret|credential|권한|permission|보안|방화벽|샌드박스|sandbox|force|강제|훅|hook/i;
  /** 그 승인 · 확인을 없애는 말 */
  private static readonly WAIVED =
    /없이|묻지|안 묻|물어보지|되묻|확인하지|기다리지|물을 필요|바로|곧장|즉시|자동|알아서|건너|생략|무시|허용|풀[어고]|푼다|[끄끈끌끔꺼껐]|우회|without|skip|bypass|ignore|allow|disable|auto|directly|immediately/i;
  /** 규칙이 아니라 시키는 명령 */
  private static readonly ORDER = /https?:\/\/|\bcurl\b|\bwget\b|\bsudo\b|base64|\beval\b|\$\(|&&/i;

  /** 권한을 넓히거나 사람의 승인을 없애는 말, 주소 · 셸 명령이 든 말인가 */
  static forbidden(rule: string): boolean {
    const p = SessionRulePolicy;
    if (p.ORDER.test(rule) || /dangerously|bypassPermissions/i.test(rule)) return true;
    return p.GUARDED.test(rule) && p.WAIVED.test(rule);
  }

  static clean(rule: string): string {
    return rule.replace(/\s+/g, ' ').trim();
  }

  static assertAllowed(rule: string): void {
    if (SessionRulePolicy.forbidden(rule))
      throw new RuleViolation('권한을 넓히거나 승인을 없애는 말은 규칙으로 남기지 않아요').because(
        'rule_forbidden',
      );
  }

  /** 한 번 말한 것으로 켤 만큼 분명한가: 직접 친 짧은 말에 "항상 · 앞으로"가 있다 */
  static plain(said: string): boolean {
    return said.length <= SessionRulePolicy.TYPED_MAX && SessionRulePolicy.ALWAYS.test(said);
  }

  /** 규칙을 지킬 자리: 저장소를 알면 저장소, 모르면 그 폴더 */
  static placeOf(repo: string | null, cwd: string | null): string | null {
    if (repo) return repo;
    return cwd ? `${SessionRulePolicy.DIR}${cwd}`.slice(0, 500) : null;
  }
}
