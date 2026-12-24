import { TargetExtractor, type TargetKind } from './targets';

// 질문 읽기: context 계획의 ⓪ 신호 모으기 (C0, docs/세션.md 10장). AI 없이 질문 글에서
// 대상(주소 · 경로 · 저장소 · 호스트), 찾을 낱말, 기간(오늘 · 어제 · 그저께 · 12월 6일 · 이번 주 · 지난주 · 최근)을 뽑는다.
// terms를 주면 ① 해석(빠른 모델이 늘린 낱말)을 흉내 낸다: 있을 때와 없을 때를 견줘 ①이 필요한지 본다.

/** 질문 파일의 한 줄 */
export interface PlanQuestionInput {
  q: string;
  /** ① 해석이 늘렸을 낱말. 없으면 질문 글의 낱말만 */
  terms?: string[];
  /** 대상을 직접 적기 (`site:bucketplace.com`, `file:job-run.ts`, `repo:kangminna/moida` 또는 그냥 열쇠) */
  targets?: string[];
  /** 정답 세션: 세션 id 앞부분 · 파일 키 조각 · 제목 조각 */
  expect?: string[];
  /** 질문의 축 (기간 · 오류 · 파일 · 사이트 · 주제 · 이어서 …), 보고에만 */
  axis?: string;
  /** 대화의 작업 폴더 (⓪의 cwd 신호) */
  cwd?: string;
}

export interface QuestionTarget {
  kind: TargetKind | null;
  key: string;
}

export interface PlanQuestion {
  text: string;
  terms: string[];
  targets: QuestionTarget[];
  window: { since: number; until: number } | null;
  expect: string[];
  axis: string | null;
  cwd: string | null;
}

/** 찾기에 뜻이 없는 말 (부탁 · 물음 · 때) */
const STOP = new Set(
  '써 줘 써줘 줘봐 해줘 해 줘요 주세요 알려줘 보여줘 찾아줘 정리해줘 어떻게 어떻게든 했지 했었지 했던 했나 한 거 것 거야 건 좀 다시 그 이 저 그거 이거 저거 뭐 뭐야 뭐였지 무엇 언제 어디 어디서 왜 오늘 어제 이번 지난 지난주 주 최근 요즘 작업 일 세션 내가 우리 이어서 계속 하던 하고 있던 있던 거기 다음'.split(
    ' ',
  ),
);
/** 낱말 끝에 붙은 조사 */
const PARTICLE =
  /(으로|에서|이한테|한테|이에게|에게|까지|부터|이랑|하고|이나|은|는|이|가|을|를|에|의|도|만|로|와|과|랑)$/;
const HOST = /^[\w-]+(\.[\w-]+)*\.(com|kr|io|net|org|ai|dev|app|co|me|so|xyz)$/i;
const DAY = 86_400_000;

export class PlanQuestionReader {
  static read(input: PlanQuestionInput, now: number): PlanQuestion {
    if (!input || typeof input.q !== 'string' || !input.q.trim())
      throw new Error('질문(q)이 비었어요');
    const text = input.q.trim();
    const targets = [
      ...PlanQuestionReader.targetsOf(text),
      ...(input.targets ?? []).map(PlanQuestionReader.explicit),
    ];
    const words = PlanQuestionReader.words(text);
    const terms = [
      ...new Set([...words, ...(input.terms ?? []).map((t) => t.trim()).filter(Boolean)]),
    ];
    return {
      text,
      terms,
      targets: PlanQuestionReader.unique(targets),
      window: PlanQuestionReader.window(text, now),
      expect: (input.expect ?? []).map((e) => e.trim()).filter(Boolean),
      axis: input.axis ?? null,
      cwd: input.cwd ?? null,
    };
  }

  /** 질문 글의 낱말: 조사를 떼고, 뜻 없는 말 · 한 글자 · 대상으로 읽힌 말은 뺀다 */
  static words(text: string): string[] {
    const out: string[] = [];
    for (const raw of text.split(/[\s,·?!"'()]+/)) {
      if (!raw || /^https?:/i.test(raw)) continue;
      let w = raw;
      if (/[가-힣]/.test(w) && w.length > 2) w = w.replace(PARTICLE, '');
      if (w.length < 2 || STOP.has(w)) continue;
      out.push(w);
    }
    return [...new Set(out)];
  }

  /** 질문 글 속의 주소 · 경로 · 저장소 · 호스트 */
  static targetsOf(text: string): QuestionTarget[] {
    const out: QuestionTarget[] = TargetExtractor.urls(text, 1).map((t) => ({
      kind: t.kind,
      key: t.key,
    }));
    for (const raw of text.split(/\s+/)) {
      // 영문 대상 뒤에 붙은 조사 (bucketplace.com에서, job-run.ts를)
      const w = raw
        .replace(/^[(]/, '')
        .replace(/(?<=[\w)])[가-힣]+$/, '')
        .replace(/[,.?!)]+$/, '');
      if (/^https?:/i.test(w)) continue;
      if (HOST.test(w)) out.push({ kind: 'site', key: w.toLowerCase().replace(/^www\./, '') });
      else if (/^[\w.-]+\/[\w.-]+$/.test(w) && !/\.[a-z0-9]{1,8}$/i.test(w))
        out.push({ kind: 'repo', key: w.toLowerCase() });
      else if (
        /^[\w@./-]+\.[a-z0-9]{1,8}$/i.test(w) &&
        /[/]|\.(ts|tsx|js|mjs|json|md|rs|py|go|sql|yml|yaml|css|html|toml)$/i.test(w)
      )
        out.push({ kind: 'file', key: w.replace(/^\.\//, '') });
    }
    return out;
  }

  private static explicit(raw: string): QuestionTarget {
    const m = /^(site|repo|file|command|pr|app):(.+)$/.exec(raw.trim());
    return m
      ? { kind: m[1] as TargetKind, key: (m[2] ?? '').trim() }
      : { kind: null, key: raw.trim() };
  }

  private static unique(targets: QuestionTarget[]): QuestionTarget[] {
    const seen = new Set<string>();
    return targets.filter((t) => {
      const id = `${t.kind}:${t.key.toLowerCase()}`;
      if (!t.key || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }

  /** 기간 말 → [since, until) (이 컴퓨터의 시간대) */
  static window(text: string, now: number): { since: number; until: number } | null {
    const d = new Date(now);
    const today = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const monday = today - ((d.getDay() + 6) % 7) * DAY;
    if (/지난\s?주/.test(text)) return { since: monday - 7 * DAY, until: monday };
    if (/이번\s?주/.test(text)) return { since: monday, until: now + 1 };
    if (/그저께|그제/.test(text)) return { since: today - 2 * DAY, until: today - DAY };
    if (/어제/.test(text)) return { since: today - DAY, until: today };
    if (/오늘/.test(text)) return { since: today, until: now + 1 };
    const day = PlanQuestionReader.day(text, d);
    if (day !== null && day <= today) return { since: day, until: day + DAY };
    if (/최근|요즘/.test(text)) return { since: now - 7 * DAY, until: now + 1 };
    return null;
  }

  /** 글 속의 날짜 하나 ("12월 6일" · "2026-12-06"). 해가 없고 반년 넘게 앞이면 지난해다 (1월에 말한 12월) */
  private static day(text: string, now: Date): number | null {
    const m =
      /(?:(\d{4})년\s?)?(\d{1,2})월\s?(\d{1,2})일/.exec(text) ??
      /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
    if (!m) return null;
    const [month, date] = [Number(m[2]) - 1, Number(m[3])];
    let at = new Date(Number(m[1] ?? now.getFullYear()), month, date);
    if (at.getMonth() !== month) return null;
    if (!m[1] && at.getTime() - now.getTime() > 183 * DAY)
      at = new Date(now.getFullYear() - 1, month, date);
    return at.getTime();
  }
}
