import { readFileSync } from 'node:fs';
import {
  type PlanAnswer,
  PlanPack,
  type PlanQuestion,
  type PlanQuestionInput,
  PlanQuestionReader,
  PlanSurvey,
  readerFor,
  SurveyLexicon,
  SurveyPack,
  TurnState,
  type TurnStateKind,
} from '@moida/transcript';
import { SessionFiles } from './session-files';
import { CliError, type Terminal } from './terminal';

const SECTION = {
  now: '지금 잇는 것',
  decided: '정한 것',
  similar: '비슷한 것',
  ref: '참고',
} as const;
const LEVEL = { full: '긴 답', raw: '원문', summary: '요약', card: '한 줄' } as const;

export interface PlanSurveyOptions {
  questions: string | null;
  tool: string | null;
  since: string | null;
  turns: string | null;
  top: string | null;
  self: string | null;
  now: string | null;
  json: boolean;
}

// moida session plan-survey: context 계획 C0 조사 (docs/세션.md 10장). 이 컴퓨터의 세션 파일로
// ⓪ 질문 읽기 → ② 후보 찾기 → ③ 점수 · 상한을 돌려, 무엇을 볼지 맞게 고르는지 잰다. AI 없음.
// 단위는 회차(C1)이고, 회차마다 다음 질문으로 한 판정(TurnState)의 분포와 표본(--turns)을 보인다.
// 고른 세션의 제목 · 맞은 대상이 화면에 나오지만 어디로도 보내지 않는다 (사람이 정답을 붙이려고 본다).
export class SessionPlanSurveyCommand {
  constructor(
    private readonly terminal: Terminal,
    private readonly files = new SessionFiles(),
  ) {}

  async run(opts: PlanSurveyOptions): Promise<void> {
    const sample = SessionPlanSurveyCommand.numbers(opts.turns ?? '0', '--turns')[0] ?? 0;
    const top = SessionPlanSurveyCommand.numbers(opts.top ?? '20', '--top')[0] ?? 20;
    const self = SessionPlanSurveyCommand.numbers(opts.self ?? '50', '--self')[0] ?? 50;
    const now = opts.now ? Date.parse(opts.now) : Date.now();
    if (Number.isNaN(now)) throw new CliError('--now는 날짜예요 (예: 2026-12-21T18:00)');
    const inputs = opts.questions ? SessionPlanSurveyCommand.load(opts.questions) : [];
    const questions = inputs.map((q) => PlanQuestionReader.read(q, now));
    const { tool, since } = SessionFiles.pick(opts.tool, opts.since);
    const found = this.files.find(tool, since);
    if (found.length === 0) {
      this.terminal.say('세션 파일이 없어요 (~/.claude/projects · ~/.codex/sessions)');
      return;
    }
    const survey = new PlanSurvey({ top, perSession: 3 });
    const readStarted = performance.now();
    for (const file of found) {
      const reader = readerFor(file.tool);
      const lines = [];
      for await (const text of SessionFiles.lines(file)) {
        reader.feedText(text);
        lines.push(...reader.take());
      }
      lines.push(...reader.finish());
      survey.add(file.key, file.tool, reader.session, lines);
    }
    const readMs = performance.now() - readStarted;
    const answers = questions.map((q) => survey.ask(q, now));
    const before = questions.map((q) => survey.ask(q, now, false));
    const checked = self > 0 ? survey.selfCheck(self, now) : null;
    const report = SessionPlanSurveyCommand.report(survey, answers, checked, questions, readMs);
    report.recallBefore = SessionPlanSurveyCommand.mean(before.map((a) => a.recall));
    if (opts.json) {
      this.terminal.say(JSON.stringify(report, null, 2));
      return;
    }
    this.print(report, answers, questions, SessionPlanSurveyCommand.sample(survey, sample));
  }

  /** 회차마다 다음 회차로 한 판정 (마지막 회차는 미정) */
  static states(survey: PlanSurvey) {
    return survey.sessions.flatMap((s) =>
      s.turns.map((turn, i) => ({
        session: s,
        turn,
        ...TurnState.of(turn, s.turns[i + 1] ?? null),
        next: s.turns[i + 1]?.ask ?? null,
      })),
    );
  }

  /** 사람이 판정을 눈으로 확인할 표본: 판정마다 고루 */
  private static sample(survey: PlanSurvey, n: number) {
    if (n <= 0) return [];
    const all = SessionPlanSurveyCommand.states(survey).filter((s) => s.turn.ask !== null);
    const kinds: TurnStateKind[] = ['resolved', 'unresolved', 'continued', 'moved', 'open'];
    const per = Math.max(1, Math.ceil(n / kinds.length));
    return kinds.flatMap((k) => {
      const of = all.filter((s) => s.state === k);
      const step = Math.max(1, Math.floor(of.length / per));
      return of.filter((_, i) => i % step === 0).slice(0, per);
    });
  }

  private print(
    report: ReturnType<typeof SessionPlanSurveyCommand.report>,
    answers: PlanAnswer[],
    questions: PlanQuestion[],
    sample: ReturnType<typeof SessionPlanSurveyCommand.states>,
  ): void {
    const say = (line = '') => this.terminal.say(line);
    const s = report.sessions;
    say(`세션 ${s.count}개 · 줄 ${n(s.lines)} · 읽기 ${sec(report.readMs)}`);
    say(
      `대상 종류: ${
        Object.entries(s.kinds)
          .map(([k, v]) => `${k} ${pct(v)}`)
          .join(' · ') || '없음'
      }`,
    );
    say(`대상이 없는 세션 ${pct(s.noTargets)}`);
    const t = report.turns;
    say(
      `회차 ${n(t.count)} · 판정: ${STATE_ORDER.map((k) => `${STATE_NAME[k]} ${pct(t.states[k] ?? 0)}`).join(' · ')}`,
    );
    say(
      `손 recall ${fix(report.recallBefore)} → 넓힌 뒤 ${fix(report.recall)} · 정밀도 ${fix(report.precision)} · 대상으로 top5 ${fix(report.self?.byTarget ?? null)} · 제목으로 top5 ${fix(report.self?.byAsk ?? null)} · 찾기 ${fix(report.ms, 1)}ms`,
    );
    if (sample.length) {
      say();
      say('판정 표본 (질문 ⇒ 다음 질문 · 판정 · 까닭)');
      for (const x of sample)
        say(
          `  [${STATE_NAME[x.state]}] ${clip(x.turn.ask, 40)} ⇒ ${clip(x.next, 30)} · ${x.why}${x.overlap === null ? '' : ` · 겹침 ${fix(x.overlap)}`}`,
        );
    }
    if (questions.length === 0) {
      say();
      say('질문 파일을 주면 질문마다 고른 회차가 나와요 (moida session plan-survey <질문.json>)');
      return;
    }
    say();
    say('질문마다');
    questions.forEach((q, i) => {
      const a = answers[i];
      if (!a) return;
      const sessions = new Set(a.picks.map((p) => p.session)).size;
      say();
      say(`[${i + 1}] ${q.text}${q.axis ? `  (${q.axis})` : ''}`);
      say(
        `  낱말: ${q.terms.join(' · ') || '-'}   대상: ${q.targets.map((t) => t.key).join(' · ') || '-'}${q.window ? '   기간 있음' : ''}`,
      );
      const graded =
        a.recall === null ? '정답 없음' : `정답 ${fix(a.recall)} · 정밀도 ${fix(a.precision)}`;
      say(
        `  고른 회차 ${a.picks.length} (세션 ${sessions}) · 그 밖 ${a.more} · ${graded} · ${fix(a.ms, 1)}ms`,
      );
      if (a.missed.length) say(`  놓친 정답: ${a.missed.join(' · ')}`);
      const pk = report.questions[i]?.pack;
      const lx = report.questions[i]?.lexicon;
      if (lx?.lexicon.length) {
        const pairs = lx.lexicon.map((l) => `${l.word} → ${l.target}`).join(' · ');
        const reach = lx.reached.length ? `   놓친 정답에 닿음: ${lx.reached.join(' · ')}` : '';
        say(`  사전: ${pairs}${reach}`);
      }
      if (pk) {
        const c = pk.sections;
        const at = pk.expect
          ? ` · 정답은 ${SECTION[pk.expect.section]}(${LEVEL[pk.expect.level]})`
          : '';
        say(
          `  묶음 ${pk.chars}자 · 지금 ${c.now} · 정한 것 ${c.decided} · 비슷한 것 ${c.similar} · 참고 ${c.ref}${at}`,
        );
      }
      a.picks.slice(0, 5).forEach((p, j) => {
        const when = p.turn.startAt ? p.turn.startAt.slice(5, 16).replace('T', ' ') : '시각 없음';
        const why = [
          ...p.why.targets,
          ...Object.entries(p.why.terms).map(([t, c]) => `${t} ${c}`),
          ...(p.why.extra ?? []),
        ].join(' · ');
        say(
          `   ${j + 1}. ${when}  ${(p.turn.ask ?? p.session.title).slice(0, 40)}  [${p.session.sourceId?.slice(0, 8) ?? p.session.key.slice(0, 20)}]  ${fix(p.score, 1)}  ${why}`,
        );
      });
    });
    say();
    say('결과는 이 화면에만 있어요. 정답(expect)을 붙여 다시 돌리면 recall이 나와요');
  }

  static report(
    survey: PlanSurvey,
    answers: PlanAnswer[],
    self: ReturnType<PlanSurvey['selfCheck']> | null,
    questions: PlanQuestion[],
    readMs: number,
  ) {
    const kinds: Record<string, number> = {};
    let total = 0;
    for (const s of survey.sessions)
      for (const t of s.targets) {
        kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
        total++;
      }
    for (const k of Object.keys(kinds)) kinds[k] = (kinds[k] ?? 0) / Math.max(1, total);
    const count = survey.sessions.length;
    const lexicon = new SurveyLexicon(survey.sessions);
    const mean = SessionPlanSurveyCommand.mean;
    const states = SessionPlanSurveyCommand.states(survey);
    const share: Partial<Record<TurnStateKind, number>> = {};
    for (const x of states) share[x.state] = (share[x.state] ?? 0) + 1 / Math.max(1, states.length);
    return {
      readMs,
      sessions: {
        count,
        lines: survey.sessions.reduce((sum, s) => sum + s.lines.length, 0),
        kinds,
        noTargets:
          survey.sessions.filter((s) => s.targets.length === 0).length / Math.max(1, count),
      },
      turns: { count: states.length, states: share },
      recall: mean(answers.map((a) => a.recall)),
      /** 관계로 넓히기(C3a) 전의 recall */
      recallBefore: null as number | null,
      precision: mean(answers.map((a) => a.precision)),
      ms: mean(answers.map((a) => a.ms)),
      self,
      questions: answers.map((a, i) => ({
        q: questions[i]?.text,
        recall: a.recall,
        precision: a.precision,
        missed: a.missed,
        more: a.more,
        /** 서버와 같은 묶기(C3b, 대화 예산) */
        pack: questions[i] ? SurveyPack.of(a.picks, questions[i], PlanPack.BUDGET.chat) : null,
        /** 말 → 대상 사전(C3c)과, 놓친 정답 가운데 사전이 닿는 것 */
        lexicon: questions[i] ? lexicon.of(questions[i], a.missed) : null,
        picks: a.picks.map((p) => ({
          session: p.session.sourceId ?? p.session.key,
          title: p.session.title,
          n: p.turn.n,
          ask: p.turn.ask,
          from: p.turn.from,
          to: p.turn.to,
          startAt: p.turn.startAt,
          score: Math.round(p.score * 100) / 100,
          why: p.why,
        })),
      })),
    };
  }

  static mean(xs: (number | null)[]): number | null {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  }

  static load(path: string): PlanQuestionInput[] {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new CliError(`질문 파일을 읽지 못했어요: ${(error as Error).message}`);
    }
    if (!Array.isArray(value) || value.length === 0)
      throw new CliError('질문 파일은 [{ "q": "…" }] 모양의 배열이에요');
    value.forEach((v, i) => {
      if (!v || typeof v !== 'object' || typeof (v as PlanQuestionInput).q !== 'string')
        throw new CliError(`질문 ${i + 1}에 q(질문 글)가 없어요`);
    });
    return value as PlanQuestionInput[];
  }

  static numbers(raw: string, name: string): number[] {
    const values = raw.split(',').map((v) => Number(v.trim()));
    if (!values.length || values.some((v) => !Number.isInteger(v) || v < 0 || v > 10_000))
      throw new CliError(`${name}는 0 이상의 정수예요 (여럿은 쉼표로)`);
    return values;
  }
}

const n = (value: number) => value.toLocaleString('en-US');
const sec = (ms: number) => `${(ms / 1000).toFixed(1)}초`;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const fix = (v: number | null, digits = 2) => (v === null ? '-' : v.toFixed(digits));
const clip = (s: string | null, max: number) =>
  !s ? '-' : s.length <= max ? s : `${s.slice(0, max - 1)}…`;
const STATE_ORDER: TurnStateKind[] = ['resolved', 'moved', 'continued', 'unresolved', 'open'];
const STATE_NAME: Record<TurnStateKind, string> = {
  resolved: '해결',
  moved: '넘어감',
  continued: '이어감',
  unresolved: '미해결',
  open: '미정',
};
