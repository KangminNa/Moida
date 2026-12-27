import type { RuleProofKind, RuleState, RuleWrittenBy } from '../session.tables';

/** 사람 id → 이름 (platform TeamNames). 웹이 이 파일의 타입을 가져가므로 platform을 불러오지 않는다 */
interface Names {
  nameOf(ownerId: string | null): string | null;
}

/** MCP session_rule_take의 답: 모델에게 줄 글 하나. 없으면 null */
export class SessionRuleTakeView {
  constructor(private readonly item: { readonly id: string; readonly ask: string } | null) {}

  toJSON() {
    return { item: this.item };
  }
}

/** MCP session_rule_answer의 답 */
export class SessionRuleAnswerView {
  constructor(
    private readonly added: number,
    private readonly again: number,
    private readonly ended: number,
  ) {}

  toJSON() {
    return { added: this.added, again: this.again, ended: this.ended };
  }
}

export type RuleLine = { id: string; rule: string; team: boolean };

/** MCP session_rules의 답: 지킬 규칙 (10줄 · 1,000자까지, 사람이 쓴 것 · 많이 말한 것 · 최근 것부터) */
export class SessionRulesView {
  private static readonly SHOWN = 10;
  private static readonly SHOWN_CHARS = 1000;
  readonly rules: readonly RuleLine[];

  constructor(rows: readonly RuleLine[]) {
    let left = SessionRulesView.SHOWN_CHARS;
    this.rules = rows
      .filter((r) => {
        if (r.rule.length > left) return false;
        left -= r.rule.length;
        return true;
      })
      .slice(0, SessionRulesView.SHOWN);
  }

  toJSON() {
    return { rules: this.rules.map(({ id, rule, team }) => ({ id, rule, team })) };
  }
}

export type RuleProofRow = {
  sessionId: string;
  /** 그 말이 있는 줄 (세션 화면의 from) */
  line: number | null;
  said: string;
  at: string;
  kind: RuleProofKind;
};
export type RuleListRow = RuleLine & {
  owner_id: string | null;
  place: string | null;
  state: RuleState;
  written_by: RuleWrittenBy;
  version: number;
  talks: number;
  broken: number;
  proofs: RuleProofRow[];
};

/** GET api/session-rules · PATCH의 답 */
export class SessionRuleListView {
  constructor(
    private readonly rows: readonly RuleListRow[],
    private readonly names: Names,
    /** 팀 규칙을 고칠 수 있는가 (관리자) */
    private readonly admin: boolean,
  ) {}

  toJSON() {
    return {
      rules: this.rows.map((r) => ({
        id: r.id,
        rule: r.rule,
        state: r.state,
        team: r.team,
        place: SessionRuleListView.placeName(r.place),
        person: this.names.nameOf(r.owner_id),
        byPerson: r.written_by === 'person',
        /** 말한 대화 수 · 켜진 뒤에 또 말한 수 */
        talks: r.talks,
        broken: r.broken,
        proofs: r.proofs,
        editable: !r.team || this.admin,
        version: r.version,
      })),
    };
  }

  /** 화면에 보일 자리: 저장소는 owner/name, 폴더(dir:/경로)는 끝 이름 */
  static placeName(place: string | null): string | null {
    if (place === null) return null;
    if (!place.startsWith('dir:')) return place.split('/').slice(1).join('/');
    return place.split(/[\\/]/).filter(Boolean).at(-1) ?? place;
  }
}
