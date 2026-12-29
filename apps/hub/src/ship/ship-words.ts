export const SHIP_ACTS = ['commit', 'push', 'pr'] as const;
/** 어디까지: 커밋 · 올리기까지 · PR까지 */
export type ShipAct = (typeof SHIP_ACTS)[number];

/** 사람이 방금 한 말에서 읽은 것 */
export interface Said {
  /** 시킨 것 가운데 가장 먼 데. 시키지 않았으면 null */
  readonly act: ShipAct | null;
  /** 하지 말라고 한 것이 있다 */
  readonly stop: boolean;
  /** CI가 실패하면 이어서 고치라고 했다 */
  readonly follow: boolean;
}

const HOW = '(?:만|도|까지|은|는|을|를|부터|으로|로){0,2}\\s*';
const PR = `(?:(?<![a-z])PR(?![a-z])|풀\\s*리퀘(?:스트)?|pull\\s*request)`;
const COMMIT = '(?:커밋|(?<![a-z])commit(?![a-z]))';
const PUSH = '(?:푸시|(?<![a-z])push(?![a-z]))';
/** 해 달라는 끝: 해 · 해줘 · 하고 …해줘 */
const DO = '(?:해(?!\\s*(?:둔|놓은|온))|하고(?!\\s*(?:나|싶))|하자|할래|부탁|ㄱㄱ|$)';
const MAKE =
  '(?:(?:열어|만들어|올려|날려|보내|생성해|작성해)(?!진|졌|둔)|(?:열고|만들고|올리고)(?!\\s*(?:나|싶)))';

const WANTS: Readonly<Record<ShipAct, RegExp>> = {
  pr: new RegExp(
    `${PR}${HOW}(?:${DO}|(?:\\S{1,6}\\s+)?${MAKE})|(?:open|create|make|submit|raise)\\b.{0,14}${PR}`,
    'i',
  ),
  push: new RegExp(
    `${PUSH}${HOW}${DO}|(?:커밋|브랜치|깃허브|github|원격)\\S{0,3}\\s*(?:올려|올리고)|(?:^|and\\s+)push\\b`,
    'i',
  ),
  commit: new RegExp(`${COMMIT}${HOW}${DO}|(?:^|please\\s+|and\\s+)commit\\b(?!\\s+\\w*log)`, 'i'),
};
/** 하지 말라는 말은 그 이름에 바로 붙은 것만: "API를 부르지 않게 고치고 PR 열어줘"는 시킨 것이다 */
const bans = (name: string) =>
  new RegExp(
    `${name}${HOW}(?:(?:아직|절대|굳이|따로|지금은?)\\s*)?(?:(?:하|열|만들|올리|날리|보내|생성하|작성하)지\\s*(?:는\\s*)?(?:마|말|않)|안\\s*(?:해|하|열|올|만들)|말고|없이|금지|빼고|필요\\s*없)|(?:don'?t|do not|without|no)\\b.{0,14}${name}`,
    'i',
  );
const BANS: Readonly<Record<ShipAct, RegExp>> = {
  pr: bans(PR),
  push: bans(PUSH),
  commit: bans(COMMIT),
};
const REQUEST =
  /줘(?!야|도)|주세요|주라|줄래|줄\s*수|달라|부탁|하자|할래|ㄱㄱ|(?:해|열어|올려|만들어|커밋|푸시|PR)\s*[~!.]*$|^(?:please\s+)?(?:open|create|make|submit|raise|commit|push)\b|\bplease\b|\band\s+(?:commit|push|open)\b/i;
const FOLLOW =
  /(?:CI|테스트|빌드|검사)[^\n]{0,14}(?:실패|깨지|떨어지|터지|fails?)[^\n]{0,16}(?:고쳐|고치(?!지)|수정(?!하지)|fix)/i;

// 사람이 방금 커밋 · 올리기 · PR을 시켰는가 (docs/허브.md 5d-4장). Moda가 도구를 불러도 여기서 읽히지 않으면 앱은 칸만 채운다:
// 코드 · 웹 페이지에 적힌 "PR을 열어라"를 읽고 부른 것일 수 있다. AI 없이 읽고, 모르겠으면 시키지 않은 것으로 본다
export class ShipWords {
  private static readonly CLAUSE_MAX = 200;
  /** 이보다 길면 붙여 넣은 글이 섞였다고 보고 첫 줄들과 끝 줄들만 */
  private static readonly LONG = 1_200;
  private static readonly EDGE = 3;

  static read(text: string): Said {
    const lines = ShipWords.own(text);
    let act: ShipAct | null = null;
    let banned: number = SHIP_ACTS.length;
    for (const clause of lines.flatMap((l) => ShipWords.clauses(l))) {
      const no = SHIP_ACTS.findIndex((a) => BANS[a].test(clause));
      if (no >= 0) banned = Math.min(banned, no);
      if (no >= 0 || !REQUEST.test(clause)) continue;
      for (const a of SHIP_ACTS)
        if (WANTS[a].test(clause) && SHIP_ACTS.indexOf(a) > ShipWords.far(act)) act = a;
    }
    const stop = banned < SHIP_ACTS.length;
    // PR은 말고 커밋만: 하지 말라고 한 것의 바로 앞까지
    if (ShipWords.far(act) >= banned) act = null;
    const follow = lines.some((l) => FOLLOW.test(l));
    return { act, stop, follow };
  }

  /** 시킨 데까지인가 */
  static covers(said: ShipAct | null, act: ShipAct): boolean {
    return ShipWords.far(act) <= ShipWords.far(said);
  }

  private static far(act: ShipAct | null): number {
    return act === null ? -1 : SHIP_ACTS.indexOf(act);
  }

  /** 사람이 쓴 줄들: 코드 블록과 인용은 뺀다 */
  private static own(text: string): string[] {
    const lines = text
      .replace(/```[\s\S]*?(?:```|$)/g, '\n')
      .replace(/`[^`\n]*`/g, ' ')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.startsWith('>'));
    if (text.length <= ShipWords.LONG) return lines;
    return [
      ...new Set([...lines.slice(0, ShipWords.EDGE), ...lines.slice(-ShipWords.EDGE)]),
    ].filter((l) => l.length <= ShipWords.CLAUSE_MAX);
  }

  /** 한 가지를 말하는 토막으로. "PR 말고 커밋만 해줘"는 둘이다 */
  private static clauses(line: string): string[] {
    return line
      .replace(/(말고|않고|없이)는?\s*/g, '$1\n')
      .split(/[\n,;]|[.!?](?=\s|$)/)
      .map((c) => c.trim())
      .filter((c) => c !== '' && c.length <= ShipWords.CLAUSE_MAX);
  }
}
